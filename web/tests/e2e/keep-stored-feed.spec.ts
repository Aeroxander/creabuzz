import { createHash } from "node:crypto";
import { dealOpening } from "@creaton/core/storage/deal.ts";
import {
  MISSED_TOPIC,
  OPENED_TOPIC,
} from "@creaton/core/storage/deal-finder.ts";
import { VIDEO_LIST_TYPE } from "@creaton/core/storage/video-list.ts";
import { storedVideoTag } from "@creaton/core/social/post-video.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { finalizeEvent } from "nostr-tools/pure";

import { keepDate } from "../../src/features/storage/lib/keep-copy.ts";
import { installFakeStorageChain } from "../helpers/fake-storage-chain";
import type { StoredMedia } from "../helpers/media-store";
import { WALLET } from "./keep-page";
import { key, ME_NSEC, ORIGIN, open } from "./video-page";

/**
 * The "Kept" line under a page of video posts: the posts of one page are read together (one look at the network's logs for
 * all of them, in batches of a bound), a post starts reading before it scrolls into view, and a read that failed says so
 * with Try again and never says Kept.
 *
 * The posts are made up here (a list, an index and a pack of a few bytes each, nothing that plays), so nothing is prepared
 * in the browser. It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";

const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");
const file = (body: Buffer, type: string): StoredMedia => ({
  hash: sha(body),
  type,
  body,
});

/** A video of its own: a list naming one size, whose index and pack are a few bytes; the files it is, and its post's tag. */
function madeUp(n: number) {
  const index = file(Buffer.alloc(120, n + 1), "application/octet-stream");
  const pack = file(Buffer.alloc(2_000, n + 101), "application/octet-stream");
  const list = file(
    Buffer.from(
      JSON.stringify({
        version: 1,
        durationMs: 2_000,
        sizes: [
          {
            codec: "avc1.42001f",
            bitsPerSecond: 1_000_000,
            pack: { hash: pack.hash, bytes: pack.body.length },
            index: { hash: index.hash, bytes: index.body.length },
            lines: 720,
            width: 1280,
            height: 720,
            framesPerSecond: 30,
          },
        ],
        audio: null,
        poster: null,
      }),
    ),
    VIDEO_LIST_TYPE,
  );
  const tag = storedVideoTag({
    list: { hash: list.hash, bytes: list.body.length },
    listUrl: `${ORIGIN}/media/${list.hash}`,
    posterUrl: null,
    width: 1280,
    height: 720,
    durationMs: 2_000,
  });
  return { files: [list, index, pack], list, tag };
}
type MadeUp = ReturnType<typeof madeUp>;

const post = (content: string, at: number, tags: string[][] = []) =>
  finalizeEvent({ kind: 1, created_at: at, tags, content }, key(ME_NSEC));

const NOW = Math.floor(Date.now() / 1000);
const videoPost = (v: MadeUp, n: number, at = NOW - 60 * n) =>
  post(`Video number ${n}`, at, [v.tag]);

/** The page's posts, in order. */
const posts = (page: Page) => page.getByTestId("social-post");
const postWith = (page: Page, text: string) =>
  posts(page).filter({ hasText: text });

/**
 * What the node was asked for in the network's logs: one entry for each ask for opened deals (the files it named, each
 * a 0x word) and a count of the asks for lost copies.
 */
function watchLogs(chain: { nodeHook: unknown }) {
  const opened: string[][] = [];
  const lost = { asks: 0 };
  chain.nodeHook = (method: string, params: unknown[]) => {
    if (method !== "eth_getLogs") return undefined;
    const topics = (params[0] as { topics: (string | string[] | null)[] })
      .topics;
    if (topics[0] === OPENED_TOPIC) opened.push((topics[3] as string[]) ?? []);
    else if (Array.isArray(topics[0]) && topics[0].includes(MISSED_TOPIC))
      lost.asks += 1;
    return undefined;
  };
  return { opened, lost };
}

/** Make `video` kept by the chain: a deal per file with every seat taken, ending `periods` periods on. */
function keepIt(
  chain: Awaited<ReturnType<typeof installFakeStorageChain>>,
  video: MadeUp,
  periods: number,
  only?: number,
) {
  const files = only === undefined ? video.files : video.files.slice(0, only);
  for (const f of files) {
    const { file: name, tree, size } = dealOpening(new Uint8Array(f.body));
    const id = chain.openElsewhere(
      { file: name, tree, size },
      { seats: 2, periods },
    );
    chain.fillSeats(id, 2);
  }
  return keepDate(
    chain.terms.genesis +
      (chain.periodNow() + 1 + periods) * chain.terms.period,
  );
}

type Chain = Awaited<ReturnType<typeof installFakeStorageChain>>;

/**
 * A page of `events` with `videos`' files, on the stand-in storage network. `setup` puts the chain as the spec needs it
 * before the page is opened, so the first read already sees it.
 */
async function openFeed(
  page: Page,
  videos: MadeUp[],
  events: ReturnType<typeof post>[],
  options: {
    size?: { width: number; height: number };
    setup?: (chain: Chain) => void;
  } = {},
) {
  await page.setViewportSize(options.size ?? { width: 1280, height: 720 });
  const chain = await installFakeStorageChain(page, {
    wallet: { account: WALLET, connected: true },
  });
  const logs = watchLogs(chain);
  options.setup?.(chain);
  await open(page, {
    ownNode: true,
    extra: events,
    files: videos.flatMap((v) => v.files),
  });
  return { chain, logs };
}

const keptText = (until: string) =>
  `Kept by the storage network until ${until}: 2 copies held now.`;
const line = (where: Locator) => where.getByTestId("kept-line");

test.describe("the Kept line under a page of posts", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.describe.configure({ mode: "default" });
  test.setTimeout(90_000);

  test("the posts of one page are read together, and each line lands under its own post", async ({
    page,
  }) => {
    const videos = Array.from({ length: 8 }, (_, n) => madeUp(n));
    const ends = new Map<number, string>();
    const { logs } = await openFeed(
      page,
      videos,
      videos.map((v, n) => videoPost(v, n)),
      {
        // A page tall enough that every post is near the screen at once.
        size: { width: 1280, height: 6_000 },
        setup: (chain) => {
          // Kept, each until a day of its own; one has only its list kept; the rest are not kept at all.
          for (const n of [0, 3, 6])
            ends.set(n, keepIt(chain, videos[n], 30 + n));
          keepIt(chain, videos[1], 40, 1);
        },
      },
    );
    for (const [n, until] of ends)
      await expect(line(postWith(page, `Video number ${n}`))).toHaveText(
        keptText(until),
        { timeout: 20_000 },
      );
    await expect(line(postWith(page, "Video number 1"))).toHaveText(
      "Part of this video is kept by the storage network.",
    );
    await page.waitForTimeout(1_000);
    for (const n of [2, 4, 5, 7])
      await expect(line(postWith(page, `Video number ${n}`))).toHaveCount(0);
    // Eight posts, one look at the opened deals and one at the lost copies, not one of each per post.
    expect(logs.opened).toHaveLength(1);
    expect(logs.opened[0]).toHaveLength(8 * 3);
    expect(logs.lost.asks).toBe(1);
  });

  test("more posts than a batch holds are read in batches of at most twelve, and every one is answered", async ({
    page,
  }) => {
    const videos = Array.from({ length: 26 }, (_, n) => madeUp(n));
    const ends = new Map<number, string>();
    const { logs } = await openFeed(
      page,
      videos,
      videos.map((v, n) => videoPost(v, n)),
      {
        size: { width: 1280, height: 14_000 },
        setup: (chain) => {
          for (const n of [0, 25])
            ends.set(n, keepIt(chain, videos[n], 30 + n));
        },
      },
    );
    for (const [n, until] of ends)
      await expect(line(postWith(page, `Video number ${n}`))).toHaveText(
        keptText(until),
        { timeout: 30_000 },
      );
    await page.waitForTimeout(1_000);
    // 12 + 12 + 2 videos: three looks at the opened deals, each for no more than twelve videos' files.
    expect(logs.opened.map((files) => files.length / 3)).toEqual([12, 12, 2]);
  });

  test("a post starts reading before it scrolls into view, and one far off is not read at all", async ({
    page,
  }) => {
    const [top, bottom] = [madeUp(0), madeUp(1)];
    const fillers = Array.from({ length: 17 }, (_, i) =>
      post(`Just a thought, number ${i}`, NOW - 120 - i),
    );
    let bottomEnds = "";
    const { logs } = await openFeed(
      page,
      [top, bottom],
      [
        videoPost(top, 0, NOW - 60),
        ...fillers,
        videoPost(bottom, 1, NOW - 1_000),
      ],
      {
        setup: (chain) => {
          keepIt(chain, top, 30);
          bottomEnds = keepIt(chain, bottom, 31);
        },
      },
    );
    await expect(line(postWith(page, "Video number 0"))).toBeVisible({
      timeout: 20_000,
    });
    const word = (hash: string) => `0x${hash}`;
    const named = () => logs.opened.flat().map((w) => w.toLowerCase());
    expect(named()).toContain(word(top.list.hash));
    const bottomPost = postWith(page, "Video number 1");
    // Far past the read-ahead (a screen and a half below the edge): nothing was read for it.
    const farOff = (await bottomPost.boundingBox())?.y ?? 0;
    expect(farOff).toBeGreaterThan((page.viewportSize()?.height ?? 0) + 1_200);
    expect(named()).not.toContain(word(bottom.list.hash));
    // Scrolled until the place for its line is 700 pixels under the bottom edge of the screen: not seen yet, but near.
    await bottomPost.getByTestId("kept-line-box").evaluate((box) => {
      let scroller = box.parentElement;
      while (scroller && getComputedStyle(scroller).overflowY !== "auto")
        scroller = scroller.parentElement;
      scroller?.scrollBy(
        0,
        box.getBoundingClientRect().top - window.innerHeight - 700,
      );
    });
    await expect(line(bottomPost)).toHaveText(keptText(bottomEnds), {
      timeout: 20_000,
    });
    // ...and it was read while its line was still below the screen.
    const place = await bottomPost.getByTestId("kept-line-box").boundingBox();
    expect(place?.y ?? 0).toBeGreaterThan(page.viewportSize()?.height ?? 0);
  });

  test("a read that failed says so with Try again, never Kept, and Try again reads again", async ({
    page,
  }) => {
    const videos = [madeUp(0), madeUp(1)];
    const ends: string[] = [];
    const { chain } = await openFeed(
      page,
      videos,
      videos.map((v, n) => videoPost(v, n)),
      {
        size: { width: 1280, height: 2_400 },
        setup: (c) => {
          for (const [n, v] of videos.entries())
            ends.push(keepIt(c, v, 30 + n));
          c.logsDown = true;
        },
      },
    );
    const sentence =
      "Couldn't check whether the storage network keeps this video.";
    for (const n of [0, 1]) {
      const one = postWith(page, `Video number ${n}`);
      await expect(one.getByTestId("kept-line-failed")).toHaveText(sentence, {
        timeout: 30_000,
      });
      await expect(one.getByTestId("kept-line-failed")).toHaveAttribute(
        "role",
        "status",
      );
      await expect(line(one)).toHaveCount(0);
    }
    await expect(page.getByText(/Kept by the storage network/)).toHaveCount(0);
    // The node answers again, but slowly: Try again is pressed from the keyboard and the read stays in flight.
    chain.logsDown = false;
    let answer: () => void = () => undefined;
    chain.holdLogs = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const first = postWith(page, "Video number 0");
    const retry = first.getByRole("button", { name: "Try again" });
    // The button is tied to its sentence for a screen reader.
    const described = await retry.getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    await expect(first.getByTestId("kept-line-failed")).toHaveAttribute(
      "id",
      described ?? "",
    );
    await expect(retry).not.toHaveAttribute("aria-disabled", "true");
    await retry.focus();
    const before = chain.logArrivals;
    await page.keyboard.press("Enter");
    await expect(first.getByTestId("kept-line-failed")).toHaveText(
      "Checking again…",
    );
    await expect(retry).toHaveAttribute("aria-disabled", "true");
    // The read's own asks reach the node (they are held there); then a press while it reads does nothing.
    await expect.poll(() => chain.logArrivals).toBeGreaterThan(before);
    await page.waitForTimeout(500);
    const asked = chain.logArrivals;
    await retry.click({ force: true });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    expect(chain.logArrivals).toBe(asked);
    chain.holdLogs = null;
    answer();
    await expect(line(first)).toHaveText(keptText(ends[0]), {
      timeout: 20_000,
    });
    // The button went with the failure: focus is on the line's place, not on the page.
    await expect(first.getByTestId("kept-line-box")).toBeFocused();
    // One read, not two: the presses while it read did not start another (one ask for opened deals, one for lost copies).
    await page.waitForTimeout(500);
    expect(chain.logArrivals - before).toBe(2);
    // The other post was not asked again by that press: it still says it could not check.
    await expect(
      postWith(page, "Video number 1").getByTestId("kept-line-failed"),
    ).toHaveText(sentence);
  });
});
