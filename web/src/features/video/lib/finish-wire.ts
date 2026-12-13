/**
 * The browser's side of "Finish posting": this account's pending notes, checked against the network with the page's own reader.
 * Loaded only when this browser holds a note (`use-finish-offers.ts`), never with the entry chunk.
 */

import {
  readItemCount,
  readItemLock,
} from "@creaton/core/storage/access-read.ts";
import { soldNetwork } from "@/features/access/lib/access-network";
import { potRead } from "@/features/pot/lib/pot-read";

import { findOffers } from "./finish-posting";
import { type PendingSale, pendingSales } from "./item-publish";
import type { Looked } from "./offer-watch";
import { pendingStorage } from "./pending-storage";

/** The sales of `pubkey` that went up and wait for their post, and whether another may still land; nothing on a build that sells nothing. */
export async function offersFor(pubkey: string): Promise<Looked> {
  const sold = soldNetwork();
  if (!sold) return { offers: [], waiting: false };
  const read = potRead();
  return findOffers({
    pending: pendingSales(pendingStorage(pubkey)),
    chainOf: (plan) => ({
      readCount: () => readItemCount(read, { access: sold.sales, plan }),
      readLock: (number) =>
        readItemLock(read, { access: sold.sales, plan, number }),
    }),
  });
}

/** Drops `record`'s note: its post is out. */
export function forgetNote(pubkey: string, record: PendingSale): void {
  pendingSales(pendingStorage(pubkey)).clearIf(record);
}
