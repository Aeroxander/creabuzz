import { itemStoreAddress } from "@creaton/core/play/game-items.ts";

/**
 * The item settings the app gives a game frame. The game's item SDK reads `creatonItemStore`, `creatonItemRpc` and
 * `creatonItemPackage` to read what the player owns; the owner address arrives separately over the item-owner bridge.
 * Only a build with an item store and a **public** item RPC (and a package digest) adds them.
 *
 * The RPC URL is handed to an untrusted game frame, so it must be a public endpoint: never use the app's own keyed
 * `VITE_CREATON_RPC_URL` here. A key in that URL belongs to the app, not to every game it frames.
 */
function rpcFromEnv(env: Record<string, unknown>): string | null {
  const raw =
    typeof env.VITE_CREATON_ITEM_RPC_URL === "string"
      ? env.VITE_CREATON_ITEM_RPC_URL.trim()
      : "";
  if (raw === "") return null;
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
  } catch {
    return null;
  }
  return raw;
}

/** Add item settings to a game URL when this build has an item store, an RPC and the game's package digest. */
export function withItemFrameSettings(
  url: string,
  packageId: string | undefined,
  env: Record<string, unknown> = import.meta.env,
): string {
  const store = itemStoreAddress(env.VITE_CREATON_ITEM_STORE);
  const rpc = rpcFromEnv(env);
  if (!store || !rpc || !packageId || !/^[0-9a-f]{64}$/.test(packageId)) {
    return url;
  }
  try {
    const target = new URL(url);
    target.searchParams.set("creatonItemStore", store);
    target.searchParams.set("creatonItemRpc", rpc);
    target.searchParams.set("creatonItemPackage", packageId);
    return target.toString();
  } catch {
    return url;
  }
}
