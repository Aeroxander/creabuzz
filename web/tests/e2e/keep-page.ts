import { dealOpening } from "@creaton/core/storage/deal.ts";
import { keepQuote, videoFiles } from "@creaton/core/storage/keep-plan.ts";
import type { VideoList } from "@creaton/core/storage/video-list.ts";
import { expect, type Page } from "@playwright/test";

import {
  keepDate,
  priceText,
} from "../../src/features/storage/lib/keep-copy.ts";
import {
  BUILD_RATE,
  type FakeStorageChain,
  installFakeStorageChain,
} from "../helpers/fake-storage-chain";
import { open, type Prepared } from "./video-page";

/**
 * What the keep specs (`keep-stored.spec.ts`, `keep-stored-recovery.spec.ts`) share: the wallet, the price worked out in
 * Node from the store's own files and the stand-in's terms, the opening each file's deal must name, and a page with a
 * posted video on the stand-in storage network.
 */

/** The wallet that pays: the video's author connects it. */
export const WALLET = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";

/** The video's files and what keeping them costs, worked out here with the shared rules, with the words the page uses. */
export function quoteFor(
  chain: FakeStorageChain,
  posted: { hash: string; bytes: number; list: VideoList },
  choice: { months: number; copies: number },
) {
  const files = videoFiles(
    { hash: posted.hash, bytes: posted.bytes },
    posted.list,
  );
  const quote = keepQuote({
    files,
    ...choice,
    terms: chain.terms,
    periodNow: chain.periodNow(),
    rate: BUILD_RATE,
  });
  if (!quote) throw new Error("no deal can run that long on this network");
  return {
    files,
    quote: {
      ...quote,
      price: priceText(quote.total),
      date: keepDate(quote.until),
    },
  };
}

/** What a file's deal must open with, worked out from the bytes the store holds. */
export function expectedOpening(body: Uint8Array | undefined) {
  if (!body) throw new Error("the store does not hold this file");
  const { file, tree, size } = dealOpening(new Uint8Array(body));
  return { file, tree, size };
}

/** The post's video at the top of the screen, so the line under it is on screen too (it is read once it is near). */
export async function showLine(page: Page) {
  await page
    .getByTestId("post-video")
    .evaluate((video) => video.scrollIntoView({ block: "start" }));
}

/** The line under the post says `text`. */
export async function keptLine(page: Page, text: string) {
  await showLine(page);
  await expect(page.getByTestId("kept-line")).toHaveText(text, {
    timeout: 20_000,
  });
}

/** A page with `prepared` posted by me, on the stand-in storage network, with the wallet connected. */
export async function openKept(
  page: Page,
  prepared: Prepared,
  chainOptions: Partial<Parameters<typeof installFakeStorageChain>[1]> = {},
) {
  const chain = await installFakeStorageChain(page, {
    wallet: { account: WALLET, connected: true },
    ...chainOptions,
  });
  const { store } = await open(page, { seed: prepared, ownNode: true });
  return { chain, store };
}

/** Open the keep dialog from the author's button on the post. */
export async function keepDialog(page: Page) {
  await page.getByTestId("social-keep-stored").click();
  const dialog = page.getByTestId("keep-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}
