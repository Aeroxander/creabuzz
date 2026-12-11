import { Film, Play } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { cn } from "@/shared/lib/cn";
import { useServerMediaSrc } from "@/shared/lib/use-server-media";

import { PLAY_COPY } from "../lib/play-copy";

/**
 * The box a video in a post takes: its own shape from the start (so nothing jumps when the picture arrives), the
 * poster under everything, and whatever the player puts on top. Pressable on its own: the post card's "open post"
 * link covers the card, and this sits above it. With `passThrough` (a poster with nothing to press, in a quote) it
 * neither sits above nor takes presses, so a press on it opens what the card's link opens.
 */
export function VideoFrame({
  width,
  height,
  boxRef,
  poster,
  posterAlt,
  children,
  overlay,
  testId,
  passThrough = false,
}: {
  width: number | undefined;
  height: number | undefined;
  boxRef?: Ref<HTMLDivElement>;
  /** The poster's address to show (already loaded), or undefined while there is none. */
  poster: string | undefined;
  /** The poster's description: "" when the player beside it carries the name. */
  posterAlt: string;
  children?: ReactNode;
  /**
   * A control in the top right corner that may open past the clip of the box, but never past the box itself: the
   * overlay is as tall as the box, so a menu in it keeps inside the frame (scrolling when it is taller) and does not
   * hang over the post's buttons below, which would take its presses. Only the control itself takes presses.
   */
  overlay?: ReactNode;
  testId: string;
  passThrough?: boolean;
}) {
  const upright = width !== undefined && height !== undefined && height > width;
  return (
    <div
      className={cn(
        "relative mt-3",
        passThrough ? "pointer-events-none" : "z-10",
        upright ? "mx-auto h-[min(32rem,70vh)] max-w-full" : "w-full",
      )}
      data-testid={testId}
      ref={boxRef}
      style={{
        aspectRatio: width && height ? `${width} / ${height}` : "16 / 9",
      }}
    >
      <div className="absolute inset-0 overflow-hidden rounded-xl border border-foreground/10 bg-black">
        {poster ? (
          <img
            alt={posterAlt}
            className="absolute inset-0 h-full w-full object-contain"
            data-testid={`${testId}-poster`}
            src={poster}
          />
        ) : posterAlt ? (
          <span
            aria-label={posterAlt}
            className="absolute inset-0 flex items-center justify-center text-white/70"
            role="img"
          >
            <Film aria-hidden className="h-8 w-8" />
          </span>
        ) : null}
        {children}
      </div>
      {overlay ? (
        <div className="pointer-events-none absolute bottom-2 right-2 top-2 z-20 flex flex-col items-end">
          {overlay}
        </div>
      ) : null}
    </div>
  );
}

/** The poster of a post's video, as the address names it: loaded with a signed read when it is on this server. */
export function usePosterSrc(
  url: string | null,
  defer: boolean,
): string | undefined {
  const poster = useServerMediaSrc(url, { defer });
  return poster.status === "ready" ? poster.src : undefined;
}

/** The press that starts a video that does not start by itself. A real button: Enter and Space press it. */
export function PlayButton({
  onPress,
  busy = false,
}: {
  onPress: () => void;
  /** Pressed and loading: it stays (and keeps focus) but does nothing more. */
  busy?: boolean;
}) {
  return (
    <button
      aria-disabled={busy || undefined}
      aria-label={PLAY_COPY.play}
      className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/80 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black aria-disabled:opacity-60"
      data-testid="post-video-play"
      onClick={busy ? undefined : onPress}
      type="button"
    >
      <Play aria-hidden className="ml-1 h-8 w-8" fill="currentColor" />
    </button>
  );
}

/** One plain sentence over the poster, in place of a player that cannot play. */
export function VideoNote({
  children,
  testId,
}: {
  children: ReactNode;
  testId: string;
}) {
  return (
    <p
      className="absolute inset-x-0 bottom-0 bg-black/75 px-3 py-2 text-sm text-white"
      data-testid={testId}
      role="status"
    >
      {children}
    </p>
  );
}
