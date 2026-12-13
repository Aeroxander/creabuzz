/**
 * The browser's side of putting a video up for sale: where the pieces of a sale come from on this page. Loaded only once a
 * priced video is picked (it brings the key-server crypto with it), never with the entry chunk.
 *
 * - the key servers: each one the build names is asked who it is and must prove it (`sale-servers.ts`);
 * - the item's key: kept on this device, locked under the account's backup key (`account-keys.ts`), BEFORE it seals anything;
 * - the video's files and the lock file: uploaded to the community's server, by the same call every other file goes by;
 * - the wallet: the account and sender the page's gate (`PotGate`) handed over, through the shared press (`sale-press.ts`);
 * - the chain: `itemCount` and `lockOf`, read at the latest block;
 * - the pending note: this browser's storage, one note per plan (`item-publish.ts`), read again after a reload.
 *
 * Everything with logic is in the alias-free files this one joins (`sale-build.ts`, `sale-run.ts`, `sale-press.ts`); this file
 * only names the browser's own parts.
 */

import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";
import {
  readItemCount,
  readItemLock,
} from "@creaton/core/storage/access-read.ts";
import { existingUserPubkey } from "@creaton/core/client/identity.ts";
import { uploadKnownFile } from "@/shared/lib/upload-blob";

import { readPart, ServerBook } from "@creaton/core/storage/video-read.ts";

import { accountKeys } from "./account-keys";
import { blobOf } from "./bytes";
import type { EncodedVideo } from "./encode";
import { pendingSales, SaleStop, type SaleTerms, settle } from "./item-publish";
import type { OlderPost } from "./older-post";
import { sellableAccess } from "./older-post";
import { olderSaleVideo } from "./older-sale";
import { pendingStorage } from "./pending-storage";
import type { PrivateKeys } from "./private-keys";
import { type SaleVideo, SaleBuilder } from "./sale-build";
import { pressSale } from "./sale-press";
import { SaleRun } from "./sale-run";
import {
  type ServerSetting,
  thresholdFor,
  verifiedServers,
} from "./sale-servers";
import { encodedSaleVideo } from "./sale-video";
import { serverFetchBytes } from "./server-video";
import { VideoStop } from "./video-copy";
import { videoHostOf } from "./video-url";

/** What the page knows once the person can sell for a project: the chain, the contract, the key servers and the sender. */
export interface SaleSetup {
  /** The project's key as the sales contract names it (`planKeyOf`). */
  plan: string;
  chainId: number;
  /** The sales contract's address. */
  sales: string;
  /** The key servers the build names. */
  servers: readonly ServerSetting[];
  /** The account the wallet shows and the sender that acts for it. */
  account: string;
  wallet: MoneyWallet;
  /** The page's reader of the chain. */
  read: ReadCall;
}

/** Reads one address as JSON, giving up after a few seconds: a server that does not answer is as good as none. */
async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * The run of a sale for `video`, with the browser's own parts: the account's keys, the key servers (each must prove itself), the
 * chain, the wallet and the pending note. `video` is made from the account's keys, which it may need (an older video's period key).
 */
async function begin(input: {
  setup: SaleSetup;
  terms: SaleTerms;
  signal?: AbortSignal;
  video: (keys: PrivateKeys) => Promise<SaleVideo>;
}): Promise<SaleRun> {
  const { setup, terms } = input;
  const pubkey = existingUserPubkey();
  const keys = pubkey ? await accountKeys() : null;
  if (!pubkey || !keys) throw new VideoStop("private-unavailable");
  const servers = await verifiedServers(setup.servers, fetchJson, input.signal);
  const video = await input.video(keys);
  const chain = {
    readCount: () =>
      readItemCount(setup.read, { access: setup.sales, plan: terms.plan }),
    readLock: (number: number) =>
      readItemLock(setup.read, {
        access: setup.sales,
        plan: terms.plan,
        number,
      }),
  };
  const builder = new SaleBuilder({
    plan: terms.plan,
    chainId: setup.chainId,
    sales: setup.sales,
    servers,
    threshold: thresholdFor(servers.length),
    video,
    keys,
    sendLock: async (bytes, hash) => {
      await uploadKnownFile({
        blob: blobOf(bytes),
        part: { hash, bytes: bytes.length },
        type: "application/json",
      });
    },
  });
  return new SaleRun({
    terms,
    builder,
    chain,
    press: pressSale({
      wallet: setup.wallet,
      account: setup.account,
      chainId: setup.chainId,
      sales: setup.sales,
      terms,
      settle: (built) => settle(chain, built),
    }),
    pending: pendingSales(pendingStorage(pubkey)),
    sleep,
  });
}

/**
 * The sale of the video in `encoded` (prepared as a private one, its key lock not made yet): its keys, its servers, its
 * uploads and its press, as a `SaleRun` the draft holds until the post is out. Throws `VideoStop("private-unavailable")` for an
 * account whose secret this page cannot read (no item key could be kept), `KeysUnreadableError` for kept keys this account
 * cannot open, and `SaleStop("servers")` for key servers that did not prove themselves.
 */
export function startSale(input: {
  setup: SaleSetup;
  terms: SaleTerms;
  encoded: EncodedVideo;
  /** The files the server already took for this video, by hash (filled in as more are sent). */
  confirmed: Map<string, string>;
  signal?: AbortSignal;
}): Promise<SaleRun> {
  return begin({
    setup: input.setup,
    terms: input.terms,
    signal: input.signal,
    video: async () =>
      encodedSaleVideo({
        encoded: input.encoded,
        send: uploadKnownFile,
        confirmed: input.confirmed,
      }),
  });
}

/**
 * The sale of an older private video of the account (`older-sale.ts`): the same run, over a video already on the server. The
 * period key it was locked under is read from this browser's keys. Throws what `startSale` throws, and
 * `SaleStop("older-key")` when this browser holds no key for the post's period.
 */
export function startOlderSale(input: {
  setup: SaleSetup;
  terms: SaleTerms;
  post: OlderPost;
  signal?: AbortSignal;
}): Promise<SaleRun> {
  const access = sellableAccess(input.post.list);
  if (!access) return Promise.reject(new SaleStop("older-key"));
  const book = new ServerBook([videoHostOf(input.post.video.listUrl)]);
  const fetchBytes = serverFetchBytes();
  return begin({
    setup: input.setup,
    terms: input.terms,
    signal: input.signal,
    video: async (keys) => {
      const periodKey = await keys.periodKey(access.plan, access.period);
      if (!periodKey) throw new SaleStop("older-key");
      try {
        return olderSaleVideo({
          post: input.post,
          periodKey,
          read: async ({ file, range, expect, signal }) =>
            (
              await readPart({
                book,
                file,
                range,
                expect,
                fetchBytes,
                signal,
              })
            ).data,
          send: uploadKnownFile,
        });
      } finally {
        periodKey.fill(0);
      }
    },
  });
}
