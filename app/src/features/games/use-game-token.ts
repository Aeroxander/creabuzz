import {
  type GameTokenManifest,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";
import { useEffect, useState } from "react";
import { gameContentBase } from "./upload-game";

/**
 * The optional early token-sale block of a package's manifest. Null while loading, when the package has no token sale,
 * or when the content host cannot be read; the sale card stays hidden then.
 */
export function useGameToken(
  packageId: string | undefined,
): GameTokenManifest | null {
  const [token, setToken] = useState<GameTokenManifest | null>(null);
  useEffect(() => {
    setToken(null);
    if (!packageId) return;
    const base = gameContentBase();
    if (!base) return;
    const abort = new AbortController();
    fetch(`${base}/g/${packageId}/game.json`, { signal: abort.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        const manifest = value === null ? null : parseGameManifest(value);
        if (!abort.signal.aborted) setToken(manifest?.token ?? null);
      })
      .catch(() => {
        // A token sale that cannot be read stays hidden; the game itself is unaffected.
      });
    return () => abort.abort();
  }, [packageId]);
  return token;
}
