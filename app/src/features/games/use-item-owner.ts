import { itemStoreAddress } from "@creaton/core/play/game-items.ts";
import { itemEntitlementTypedData } from "@creaton/core/play/item-entitlement.ts";
import { matchKeyToBytes32 } from "@creaton/core/play/match-attestation.ts";
import { useCallback, useEffect, type RefObject } from "react";
import { useSender } from "../money/sender";

/**
 * Tell a game frame which account owns its items. The game's item SDK asks with `{source:"creaton-items", type:"ready"}`
 * and receives `{source:"creaton-room", type:"item-owner", owner}`. Nothing is asked until a game asks, so games without
 * items do not make the wallet/passkey lookup. The owner is a public address, not a credential; it goes only to the
 * frame's own origin and never reloads the game.
 */
export interface ItemBridgeContext {
  /** The lobby match key; required to sign an ItemEntitlement proof for the host. */
  matchKey?: string;
  /** The game package digest the item proof is for. */
  packageId?: string;
}

function itemStoreFromEnv(): string | null {
  return itemStoreAddress(import.meta.env.VITE_CREATON_ITEM_STORE);
}

function itemChainFromEnv(): number | null {
  const chainId = Number(import.meta.env.VITE_CREATON_CHAIN_ID);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : null;
}

/**
 * The bridge also answers `item-entitlement`: it asks the chosen wallet/passkey sender to sign an EIP-712 proof binding
 * the owner, match, package, requested SKUs and a short deadline. The game sends that proof to the host, which verifies
 * it and reads the item balances; an owner address alone is never treated as proof.
 */
export function useItemOwnerBridge(
  frameRef: RefObject<HTMLIFrameElement | null>,
  gameOrigin: string,
  context: ItemBridgeContext = {},
): void {
  const sender = useSender();
  const matchKey = context.matchKey;
  const packageId = context.packageId;
  const send = useCallback(async () => {
    if (!gameOrigin) return;
    let owner: string | null = null;
    try {
      owner = await sender.connectedAddress();
    } catch {
      owner = null;
    }
    const frame = frameRef.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage(
      { source: "creaton-room", type: "item-owner", owner },
      gameOrigin,
    );
  }, [frameRef, gameOrigin, sender]);
  useEffect(() => {
    if (!gameOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.origin !== gameOrigin) return;
      const data: unknown = event.data;
      if (!data || typeof data !== "object") return;
      const message = data as {
        source?: unknown;
        type?: unknown;
        skus?: unknown;
        deadline?: unknown;
      };
      if (message.source !== "creaton-items") return;
      if (message.type === "ready") {
        void send();
        return;
      }
      if (message.type !== "item-entitlement") return;
      const skus = Array.isArray(message.skus)
        ? message.skus.filter((sku): sku is string => typeof sku === "string")
        : [];
      const deadline =
        typeof message.deadline === "number" ? message.deadline : 0;
      void (async () => {
        let proof: {
          owner: string;
          signature: string;
          deadline: number;
        } | null = null;
        try {
          const owner = await sender.connectedAddress();
          const store = itemStoreFromEnv();
          const chainId = itemChainFromEnv();
          if (
            owner &&
            matchKey &&
            packageId &&
            store &&
            chainId !== null &&
            skus.length > 0 &&
            Number.isInteger(deadline) &&
            deadline > 0
          ) {
            const signature = await sender.signTypedData(
              owner,
              itemEntitlementTypedData({
                chainId,
                itemStore: store,
                owner,
                matchKey: matchKeyToBytes32(matchKey),
                packageId,
                skus,
                deadline,
              }),
            );
            proof = { owner, signature, deadline };
          }
        } catch {
          proof = null;
        }
        const frame = frameRef.current;
        if (!frame?.contentWindow) return;
        frame.contentWindow.postMessage(
          proof
            ? {
                source: "creaton-room",
                type: "item-entitlement",
                ...proof,
              }
            : {
                source: "creaton-room",
                type: "item-entitlement",
                error: "proof_unavailable",
              },
          gameOrigin,
        );
      })();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    frameRef,
    gameOrigin,
    send,
    matchKey,
    packageId,
    sender.connectedAddress,
    sender.signTypedData,
  ]);
}
