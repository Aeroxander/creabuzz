/**
 * What opens the keep dialog, for both places that offer it (right after posting a video, and the author's button on the
 * post). It draws nothing when this build names no storage network; otherwise it draws the caller's own button, and the
 * dialog, a chunk of its own, is loaded the first time it is pressed.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";
import {
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useRef,
  useState,
} from "react";

import { keepOffered } from "../lib/keep-view";
import { storageNetwork } from "../lib/storage-network";

const KeepStoredDialog = lazy(() => import("./KeepStoredDialog"));

export function KeepStoredButton({
  video,
  children,
}: {
  video: StoredVideoRef;
  /** The button: pressing it calls `open`; `ref` is where focus goes back when the dialog closes. */
  children: (
    open: () => void,
    ref: RefObject<HTMLButtonElement | null>,
  ) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Kept once loaded, so the dialog can close the way it opened and hand focus back.
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  const offered = keepOffered(storageNetwork(), { kind: "stored", ref: video });
  if (!offered) return null;
  return (
    <>
      {children(() => {
        setLoaded(true);
        setOpen(true);
      }, ref)}
      {loaded ? (
        <Suspense fallback={null}>
          <KeepStoredDialog
            onClose={() => setOpen(false)}
            open={open}
            returnFocus={ref}
            video={offered}
          />
        </Suspense>
      ) : null}
    </>
  );
}
