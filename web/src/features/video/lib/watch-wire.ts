/**
 * The app's wiring of private-video watching to this community's server: the account's reading key and its public
 * record, the box and the record that names it, and the key desk a player asks.
 *
 * Everything with logic is in the alias-free files beside this one (`reading-key.ts`, `box-record.ts`,
 * `watch-desk.ts`, `watch-actions.ts`); this file only connects them to the server, the signer and the kept keys.
 */

import { existingUserPubkey } from "@creaton/core/client/identity.ts";
import {
  firstDeskWithKey,
  type KeyDesk,
} from "@creaton/core/storage/key-desk.ts";
import type { Part } from "@creaton/core/storage/video-list.ts";
import { ServerBook, readPart } from "@creaton/core/storage/video-read.ts";
import { hexOf } from "@creaton/core/storage/seal-lock.ts";

import { queryEvents } from "@/shared/lib/nostr-client";
import { publishAsUser } from "@/shared/lib/publish-as-user";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { uploadKnownFile } from "@/shared/lib/upload-blob";

import { soldNetwork } from "@/features/access/lib/access-network";
import type { LockPlace } from "@/features/access/lib/sold-wire";

import { accountDesk, accountKeys, accountSecret } from "./account-keys";
import { findBoxPart } from "./box-lookup";
import {
  deriveReadingSecret,
  READING_RECORD_KIND,
  READING_RECORD_NAME,
  type RecordEvent,
  type RecordTemplate,
  readingKeyFrom,
  readingKeyHex,
  readingRecordTemplate,
} from "./reading-key";
import { serverFetchBytes } from "./server-video";
import { type WatchDesk, watchDesk } from "./watch-desk";

/** The media type a box is sent as: bytes with no meaning to the server, stored and served as a download. */
const BOX_TYPE = "application/octet-stream";

/** This account's reading secret, or null when this page cannot read the account's own secret. */
export async function accountReadingSecret(): Promise<Uint8Array | null> {
  const secret = accountSecret();
  return secret ? deriveReadingSecret(secret) : null;
}

/** The reading key a person published on this server, or null when they have not (or it is not theirs or not usable). */
export async function findReadingKey(
  person: string,
): Promise<Uint8Array | null> {
  const records = await queryEvents(relayWsUrl(), {
    kinds: [READING_RECORD_KIND],
    authors: [person],
    "#d": [READING_RECORD_NAME],
    limit: 5,
  });
  return readingKeyFrom(person, records as RecordEvent[]);
}

/** Sends a box to this community's server; resolves once the server's answer names exactly `part`. */
export async function uploadBox(
  bytes: Uint8Array,
  part: Part,
  signal: AbortSignal,
): Promise<void> {
  await uploadKnownFile({
    blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: BOX_TYPE }),
    part,
    type: BOX_TYPE,
    signal,
  });
}

/** Signs a record as the person and publishes it; throws when the server refuses it. */
export async function publishRecord(template: RecordTemplate): Promise<void> {
  await publishAsUser(
    template,
    "The server did not accept this change. Try again.",
  );
}

/**
 * Makes this account findable: publishes its reading key as a small public record, once for each page load, unless
 * the server already has exactly this key from this account. Called when a private video is shown as locked to the
 * person, so a creator can then pick them. Nothing is shown and nothing is thrown: a record that could not be sent is
 * tried again the next time a private video is shown as locked.
 */
const shared = new Map<string, Promise<void>>();
export function shareReadingKey(): void {
  const me = existingUserPubkey();
  if (!me || shared.has(me)) return;
  const sending = (async () => {
    const secret = await accountReadingSecret();
    if (!secret) return;
    const key = readingKeyHex(secret);
    const published = await findReadingKey(me);
    if (published && hexOf(published) === key) return;
    await publishRecord(readingRecordTemplate(key));
  })();
  shared.set(me, sending);
  sending.catch(() => {
    if (shared.get(me) === sending) shared.delete(me);
  });
}

/**
 * The desk of what the creator sells, or null when this build sells nothing or has no key servers. Its code (the key-server
 * crypto) is loaded when the first key is asked for, never with the page.
 */
function soldDeskLazy(place?: LockPlace): KeyDesk | null {
  if (!soldNetwork()) return null;
  let loaded: Promise<KeyDesk | null> | null = null;
  return {
    async keyFor(request) {
      loaded ??= import("@/features/access/lib/sold-wire").then((m) =>
        m.soldDesk(place),
      );
      const desk = await loaded;
      return desk ? desk.keyFor(request) : { ok: false, reason: "not-held" };
    },
  };
}

/**
 * The desk a player of a video on `host` asks: the keys this device holds first (a creator's own, and ones kept from
 * an earlier watching), then the box the creator named. `confirm` keeps a key the box gave once it opened the video.
 * With `skipKept`, only the box is asked: a kept key did not open the video, and the key the box gives, once it has,
 * takes the kept one's place (never for the signed-in person's own videos, whose key is the only copy of it).
 */
export function videoDeskFor(
  host: string,
  skipKept = false,
  list?: string,
): {
  desk: KeyDesk;
  confirm: WatchDesk["confirm"];
} {
  // The same list hash the player opens: a lock published for another list is never taken for this video's.
  const sold = soldDeskLazy(list ? { host, list } : undefined);
  const watch = watchDesk({
    readingSecret: accountReadingSecret,
    findBox: (plan, period) => findBoxPart(plan, period),
    readBox: async (part, signal) => {
      const read = await readPart({
        book: new ServerBook([host]),
        file: part,
        range: null,
        expect: part,
        fetchBytes: serverFetchBytes(),
        signal,
      });
      return read.data;
    },
    remember: async (plan, period, key) => {
      const keys = await accountKeys();
      if (!keys) throw new Error("this device keeps no keys for this account");
      await keys.remember(plan, period, key, {
        replace: plan !== existingUserPubkey()?.toLowerCase(),
      });
    },
  });
  return {
    desk: skipKept
      ? watch
      : firstDeskWithKey([accountDesk, ...(sold ? [sold] : []), watch]),
    confirm: (plan, period) => watch.confirm(plan, period),
  };
}
