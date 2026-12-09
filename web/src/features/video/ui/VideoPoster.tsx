import type { PostVideo } from "@creaton/core/social/post-video.ts";

import { PLAY_COPY } from "../lib/play-copy";
import { usePosterSrc, VideoFrame } from "./VideoFrame";

/**
 * A post's video as its poster only, named "Video": in a quoted post, where nothing plays, and while the player
 * itself is still loading. In a quote (`inQuote`) a press on it goes through to the quote card's own link, which opens
 * the quoted post; while loading in a post it stays above the card's link, as the player will.
 */
export function VideoPoster({
  video,
  inQuote = false,
}: {
  video: PostVideo;
  inQuote?: boolean;
}) {
  const ref = video.ref;
  const poster = usePosterSrc(ref.posterUrl, false);
  return (
    <VideoFrame
      height={ref.height}
      passThrough={inQuote}
      poster={poster}
      posterAlt={PLAY_COPY.video}
      testId="post-video-poster-only"
      width={ref.width}
    />
  );
}
