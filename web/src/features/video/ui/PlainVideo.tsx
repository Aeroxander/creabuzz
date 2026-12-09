import { useEffect, useRef, useState } from "react";

import type { PlainVideoRef } from "@creaton/core/social/post-video.ts";

import {
  loadingWords,
  type PlayProblem,
  playProblemWords,
} from "../lib/play-copy";
import {
  OriginalRefused,
  originalLimit,
  readOriginal,
} from "../lib/read-original";
import { serverFetchStream } from "../lib/server-video";
import { useNearScreen } from "../lib/use-video-view";
import { videoHostOf } from "../lib/video-url";
import { PlayButton, usePosterSrc, VideoFrame, VideoNote } from "./VideoFrame";

/** Why an original was not played: too large for this device, or (a changed file, a failed read) not now. */
function problemOf(error: unknown): PlayProblem {
  // A browser that cannot find room for the file says so with a RangeError.
  return (error instanceof OriginalRefused && error.reason === "too-large") ||
    error instanceof RangeError
    ? "too-large"
    : "unavailable";
}

type Plain =
  | { step: "idle" }
  | { step: "loading"; percent: number }
  | { step: "ready"; src: string }
  | { step: "failed"; problem: PlayProblem };

/**
 * A video posted as the file it was (a browser that could not prepare it). It can be large, so it never starts by
 * itself: "Play video" reads the whole file with a signed read, hashing it as it arrives, and hands it to a plain
 * player only when it is the file the post names (`read-original.ts`: never held twice, and not read at all when it
 * is larger than this device should hold). The file's object URL is let go when the post leaves the page. After a
 * failed read, "Play video" is offered again.
 */
export function PlainVideo({
  video,
  name,
}: {
  video: PlainVideoRef;
  name: string;
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const near = useNearScreen(box);
  const poster = usePosterSrc(video.posterUrl, !near);
  const [state, setState] = useState<Plain>({ step: "idle" });
  const element = useRef<HTMLVideoElement | null>(null);
  const loading = useRef<AbortController | null>(null);

  // Whatever is being read stops, and the file is let go, when the post leaves the page.
  useEffect(
    () => () => {
      loading.current?.abort();
      loading.current = null;
    },
    [],
  );
  const src = state.step === "ready" ? state.src : null;
  useEffect(() => {
    if (!src) return;
    // The person pressed play: play it as soon as it is there, and keep their focus on the player that replaced the
    // button they pressed.
    const video = element.current;
    if (video && document.activeElement === document.body) video.focus();
    video?.play().catch(() => {});
    return () => URL.revokeObjectURL(src);
  }, [src]);

  const press = () => {
    void load();
  };
  const load = async () => {
    if (loading.current) return;
    const controller = new AbortController();
    loading.current = controller;
    setState({ step: "loading", percent: 0 });
    let shownTenth = 0;
    try {
      const blob = await readOriginal({
        fetchStream: serverFetchStream(),
        host: videoHostOf(video.url),
        part: { hash: video.hash, bytes: video.bytes },
        limitBytes: originalLimit(
          (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
        ),
        signal: controller.signal,
        onProgress: (got) => {
          const tenth = Math.floor((10 * got) / video.bytes);
          if (tenth <= shownTenth) return;
          shownTenth = tenth;
          setState({ step: "loading", percent: tenth * 10 });
        },
      });
      if (controller.signal.aborted) return;
      setState({ step: "ready", src: URL.createObjectURL(blob) });
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({ step: "failed", problem: problemOf(error) });
      }
    } finally {
      if (loading.current === controller) loading.current = null;
    }
  };

  return (
    <VideoFrame
      boxRef={setBox}
      height={video.height}
      poster={poster}
      posterAlt=""
      testId="post-video"
      width={video.width}
    >
      {state.step === "ready" ? (
        // biome-ignore lint/a11y/useMediaCaption: a post's video has no captions to offer yet; its words name it.
        <video
          aria-label={name}
          className="absolute inset-0 h-full w-full"
          controls
          data-testid="post-video-player"
          onError={() => setState({ step: "failed", problem: "cannot-play" })}
          playsInline
          poster={poster}
          ref={element}
          src={state.src}
        />
      ) : null}
      {state.step === "idle" ? (
        <PlayButton onPress={press} />
      ) : state.step === "loading" ? (
        <>
          <PlayButton busy onPress={press} />
          <VideoNote testId="post-video-loading">
            {loadingWords(state.percent)}
          </VideoNote>
        </>
      ) : state.step === "failed" ? (
        <>
          {state.problem === "too-large" ? null : (
            <PlayButton onPress={press} />
          )}
          <VideoNote testId="post-video-problem">
            {playProblemWords(state.problem)}
          </VideoNote>
        </>
      ) : null}
    </VideoFrame>
  );
}
