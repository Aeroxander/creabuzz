/**
 * Asks this community's server which box a creator's record names for a period. A small file of its own so the keys of
 * the signed-in account (`account-keys.ts`) and the watching of other people's videos (`watch-wire.ts`) can both ask
 * without importing each other.
 */

import type { Part } from "@creaton/core/storage/video-list.ts";

import { queryEvents } from "@/shared/lib/nostr-client";
import { relayWsUrl } from "@/shared/lib/relay-url";

import { boxPartFrom, boxRecordName } from "./box-record";
import { READING_RECORD_KIND, type RecordEvent } from "./reading-key";

/** The box a creator's record names for a period, or null when there is none. Throws when the server cannot be asked. */
export async function findBoxPart(
  plan: string,
  period: number,
): Promise<Part | null> {
  const records = await queryEvents(relayWsUrl(), {
    kinds: [READING_RECORD_KIND],
    authors: [plan],
    "#d": [boxRecordName(period)],
    limit: 5,
  });
  return boxPartFrom(plan, period, records as RecordEvent[])?.part ?? null;
}
