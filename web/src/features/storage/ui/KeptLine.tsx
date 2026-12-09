/**
 * The line under a stored video, for everyone: whether the storage network keeps it and until when, read from the chain
 * once the post is near the screen. Only the video's list (its hash and address) is taken from the post; the list is
 * read with the player's own hash check, and everything said comes from the chain. Nothing is drawn while it is read,
 * when a read failed or could not be finished, or when none of it is kept.
 *
 * Lazy-loaded: a build that names no storage network never loads it.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import { useQuery } from "@tanstack/react-query";
import { HardDrive } from "lucide-react";
import { useState } from "react";

import { serverFetchBytes } from "../../video/lib/server-video";
import { useNearScreen } from "../../video/lib/use-video-view";
import { videoHostOf } from "../../video/lib/video-url";
import { readKeptLine, readVideoList } from "../lib/keep-reads";
import { keptLineView } from "../lib/keep-view";
import {
  storageLogs,
  storageNetwork,
  storageRead,
} from "../lib/storage-network";

const FIVE_MINUTES = 5 * 60_000;

export default function KeptLine({ video }: { video: StoredVideoRef }) {
  const settings = storageNetwork();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const near = useNearScreen(box);
  const kept = useQuery({
    queryKey: ["storage", "kept", video.list.hash],
    enabled: near && settings !== null,
    staleTime: FIVE_MINUTES,
    retry: 1,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!settings) return null;
      const list = await readVideoList({
        listPart: video.list,
        host: videoHostOf(video.listUrl),
        fetchBytes: serverFetchBytes(),
        signal,
      });
      return readKeptLine({
        read: storageRead(),
        logs: storageLogs(),
        settings,
        listPart: video.list,
        list,
      });
    },
  });
  const text = keptLineView({ isError: kept.isError, data: kept.data });
  return (
    <div className="relative z-10 mt-1.5 min-h-px" ref={setBox}>
      {text ? (
        <p
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="kept-line"
        >
          <HardDrive aria-hidden className="h-3.5 w-3.5 shrink-0" />
          {text}
        </p>
      ) : null}
    </div>
  );
}
