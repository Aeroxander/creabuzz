/**
 * The picture size a person chose for videos, shared by every video on the page: one choice, kept on this device
 * (`@creaton/core/storage/video-quality.ts`), applied to all of them. Every mounted player follows a change at once,
 * in this tab and in others. Storage that refuses keeps the choice in memory for this page, so the menu still works.
 */

import { useSyncExternalStore } from "react";

import {
  QUALITY_KEY,
  type Quality,
  type QualityStorage,
  readQuality,
  saveQuality,
} from "@creaton/core/storage/video-quality.ts";

const listeners = new Set<() => void>();
/** The choice as this page holds it; undefined until first read. */
let current: Quality | undefined;

function storage(): QualityStorage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function read(): Quality {
  if (current === undefined) current = readQuality(storage());
  return current;
}

/**
 * Choose a size (its lines), or null for Auto: held for this page first, then saved on this device (storage that
 * refuses does not stop the choice), and shown to every video at once.
 */
export function chooseVideoQuality(quality: Quality): void {
  current = quality;
  saveQuality(storage(), quality);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab chose: its choice is newer than what this page holds.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== QUALITY_KEY && event.key !== null) return;
    current = readQuality(storage());
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The shared choice as a store: what `useVideoQuality` reads, and what its test drives without a screen. */
export const videoQualityStore = { read, subscribe };

/** The saved choice (a size's lines, or null for Auto). A video that has no such size plays Auto for itself. */
export function useVideoQuality(): Quality {
  return useSyncExternalStore(
    videoQualityStore.subscribe,
    videoQualityStore.read,
    () => null,
  );
}
