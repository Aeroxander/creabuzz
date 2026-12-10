/**
 * The line under a stored video, for everyone: whether the storage network keeps it and until when, read from the chain
 * a little before the post scrolls into view. Only the video's list (its hash and address) is taken from the post; the
 * list is read with the player's own hash check, and everything said comes from the chain. The posts of one page ask
 * together and are answered by one batch of reads (`lib/kept-batch.ts`), not one set of reads per post.
 *
 * Nothing is drawn while it is read, or when none of the video is kept, or when a look could not be finished. A read
 * that failed says so, in a sentence with Try again, and never says "Kept".
 *
 * Lazy-loaded: a build that names no storage network never loads it.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import { useQuery } from "@tanstack/react-query";
import { HardDrive } from "lucide-react";
import { useId, useState } from "react";

import { useFocusAfterRetry, useReadRetry } from "../../pot/use-read-retry";
import { serverFetchBytes } from "../../video/lib/server-video";
import { useNearScreen } from "../../video/lib/use-video-view";
import { videoHostOf } from "../../video/lib/video-url";
import { KEPT_LINE_AGAIN, KEPT_LINE_FAILED } from "../lib/keep-copy";
import { readKeptLines, readVideoList } from "../lib/keep-reads";
import { KeptBatcher } from "../lib/kept-batch";
import { keptLineView } from "../lib/keep-view";
import {
  storageLogs,
  storageNetwork,
  storageRead,
} from "../lib/storage-network";

const FIVE_MINUTES = 5 * 60_000;
/** How far from the screen a post starts reading its line: about a screen and a half, so it is there on arrival. */
const READ_AHEAD = "1000px";

/** Every post on the page asks this one batcher, so the asks of a page become one set of chain reads. */
let batcher: KeptBatcher | null = null;
function sharedBatcher(
  settings: NonNullable<ReturnType<typeof storageNetwork>>,
): KeptBatcher {
  batcher ??= new KeptBatcher({
    readLines: (videos) =>
      readKeptLines({
        read: storageRead(),
        logs: storageLogs(),
        settings,
        videos,
      }),
  });
  return batcher;
}

export default function KeptLine({ video }: { video: StoredVideoRef }) {
  const settings = storageNetwork();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const near = useNearScreen(box, {
    margin: READ_AHEAD,
    inScroller: true,
  });
  const key = ["storage", "kept", video.list.hash] as const;
  const kept = useQuery({
    queryKey: key,
    enabled: near && settings !== null,
    staleTime: FIVE_MINUTES,
    retry: 1,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => {
      if (!settings) return Promise.resolve(null);
      return sharedBatcher(settings).request(
        {
          listPart: video.list,
          readList: (listSignal) =>
            readVideoList({
              listPart: video.list,
              host: videoHostOf(video.listUrl),
              fetchBytes: serverFetchBytes(),
              signal: listSignal,
            }),
        },
        signal,
      );
    },
  });
  // A failure stays on screen while Try again reads again, so the button the person pressed keeps its focus.
  const failure = useReadRetry(kept, key);
  const view = keptLineView({
    failed: failure.error !== null,
    data: kept.data,
  });
  // Once Try again found the answer its button is gone: focus goes to the line's place instead of falling to the page.
  useFocusAfterRetry(failure.error !== null, failure, () => box);
  const sentence = useId();
  return (
    <div
      className="relative z-10 mt-1.5 min-h-px outline-none"
      data-testid="kept-line-box"
      ref={setBox}
      tabIndex={-1}
    >
      {view?.kind === "kept" ? (
        <p
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="kept-line"
        >
          <HardDrive aria-hidden className="h-3.5 w-3.5 shrink-0" />
          {view.text}
        </p>
      ) : null}
      {view?.kind === "failed" ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <p id={sentence} role="status" data-testid="kept-line-failed">
            {kept.isFetching ? KEPT_LINE_AGAIN : KEPT_LINE_FAILED}
          </p>
          <button
            type="button"
            className="min-h-6 rounded-sm px-1 font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
            aria-describedby={sentence}
            aria-disabled={kept.isFetching}
            data-testid="kept-line-retry"
            // A press while it reads asks for nothing more: a read with no answer yet has one query in flight, and
            // asking again joins it (the spec presses it twice during a read and counts the asks).
            onClick={failure.retry}
          >
            Try again
          </button>
        </div>
      ) : null}
    </div>
  );
}
