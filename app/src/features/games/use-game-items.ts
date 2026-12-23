import {
  type GameItemManifest,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";
import { useEffect, useState } from "react";
import { gameContentBase } from "./upload-game";

/**
 * The item catalog a package's manifest lists, read from the content host. Empty while loading, when the package lists
 * no items, or when the content host is not reachable; the shelf simply stays hidden then.
 */
export function useGameItems(
  packageId: string | undefined,
): GameItemManifest[] {
  const [items, setItems] = useState<GameItemManifest[]>([]);
  useEffect(() => {
    setItems([]);
    if (!packageId) return;
    const base = gameContentBase();
    if (!base) return;
    const abort = new AbortController();
    const manifestUrl = `${base}/g/${packageId}/game.json`;
    fetch(manifestUrl, { signal: abort.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        const manifest = value === null ? null : parseGameManifest(value);
        if (!abort.signal.aborted) setItems(manifest?.items ?? []);
      })
      .catch(() => {
        // A catalog that cannot be read leaves the shelf hidden; the game itself is unaffected.
      });
    return () => abort.abort();
  }, [packageId]);
  return items;
}
