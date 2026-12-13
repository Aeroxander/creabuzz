import { fileURLToPath } from "node:url";
import {
  type Browser,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { parseVideoList } from "@creaton/core/storage/video-list.ts";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";

import { createMediaStore, type StoredMedia } from "../helpers/media-store";
import { createMockRelay } from "./mock-relay";

/**
 * The page the video specs drive (`video-post.spec.ts`, `video-recovery.spec.ts`): a signed-in composer on a mocked
 * server and media store, with counters for what preparing and playing must close.
 */

const PORT = process.env.E2E_PORT ?? "4173";
export const ORIGIN = `http://127.0.0.1:${PORT}`;
export const key = (hex: string) =>
  Uint8Array.from(hex.match(/.{2}/g) ?? [], (b) => Number.parseInt(b, 16));
export const ME_NSEC = "5a".repeat(32);
export const ME = getPublicKey(key(ME_NSEC));
/** Another account, for the person who is not the one who posted. */
export const OTHER_NSEC = "6b".repeat(32);
const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
export const CLIP = fixture("clip-720p.webm");
export const ORIGINAL = fixture("clip-original.mp4");
export const CLIP_60_ODD = fixture("clip-60fps-odd.webm");

/**
 * Counts what the preparing code must close: VideoFrames it made, encoders and sound graphs still open, and frame
 * callbacks asked for. Read with `window.__videoCounts()`.
 */
function countOpenThings() {
  const frames = { open: 0 };
  const encoders = new Set<{ state: string }>();
  const graphs = new Set<{ state: string }>();
  let frameCallbacks = 0;
  const w = window as unknown as Record<string, unknown>;
  const Frame = w.VideoFrame as
    | (new (
        ...args: unknown[]
      ) => { close(): void })
    | undefined;
  if (Frame) {
    w.VideoFrame = class extends Frame {
      private counted = true;
      constructor(...args: unknown[]) {
        super(...args);
        frames.open += 1;
      }
      close() {
        if (this.counted) {
          this.counted = false;
          frames.open -= 1;
        }
        super.close();
      }
    };
  }
  for (const name of ["VideoEncoder", "AudioEncoder", "AudioContext"]) {
    const Base = w[name] as
      | (new (
          ...args: unknown[]
        ) => { state: string })
      | undefined;
    if (!Base) continue;
    const kept = name === "AudioContext" ? graphs : encoders;
    w[name] = class extends Base {
      constructor(...args: unknown[]) {
        super(...args);
        kept.add(this);
      }
    };
  }
  const ask = HTMLVideoElement.prototype.requestVideoFrameCallback;
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
    frameCallbacks += 1;
    return ask.call(this, callback);
  };
  w.__videoCounts = () => ({
    frames: frames.open,
    encoders: [...encoders].filter((e) => e.state !== "closed").length,
    graphs: [...graphs].filter((g) => g.state !== "closed").length,
    frameCallbacks,
  });
}

type Counts = {
  frames: number;
  encoders: number;
  graphs: number;
  frameCallbacks: number;
};
export const counts = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __videoCounts: () => Counts }).__videoCounts(),
  );

/**
 * Watches the players on the page: the most frames any video element has shown (kept after the element is gone), and
 * the object URLs made for a MediaSource that were never revoked. Read with `window.__players()`.
 */
function watchPlayers() {
  const w = window as unknown as Record<string, unknown>;
  let mostFrames = 0;
  setInterval(() => {
    for (const video of document.querySelectorAll("video")) {
      const shown = video.getVideoPlaybackQuality().totalVideoFrames;
      if (shown > mostFrames) mostFrames = shown;
    }
  }, 50);
  const open = new Set<string>();
  let made = 0;
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (thing: Blob | MediaSource) => {
    const url = create(thing);
    if (typeof MediaSource !== "undefined" && thing instanceof MediaSource) {
      open.add(url);
      made += 1;
    }
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    open.delete(url);
    revoke(url);
  };
  w.__players = () => ({ mostFrames, made, open: open.size });
}

/**
 * Makes every video encoder look behind for 150 ms of every 400 (its queue reads 5), as a slow machine does, so
 * preparing pauses for it again and again; counts the pauses in `window.__holds`.
 */
function forceHolds() {
  const w = window as unknown as Record<string, unknown>;
  const Encoder = w.VideoEncoder as { prototype: object } | undefined;
  if (!Encoder) return;
  const real = Object.getOwnPropertyDescriptor(
    Encoder.prototype,
    "encodeQueueSize",
  );
  Object.defineProperty(Encoder.prototype, "encodeQueueSize", {
    get(this: unknown) {
      if (performance.now() % 400 < 150) return 5;
      return real?.get?.call(this) ?? 0;
    },
  });
  w.__holds = 0;
  const pause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement) {
    if (!this.paused) w.__holds = (w.__holds as number) + 1;
    return pause.call(this);
  };
}

type Players = { mostFrames: number; made: number; open: number };
export const players = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __players: () => Players }).__players(),
  );

/** How many frames the player has shown so far. */
export const framesOf = (player: Locator) =>
  player.evaluate(
    (video: HTMLVideoElement) =>
      video.getVideoPlaybackQuality().totalVideoFrames,
  );

/** The player shows new frames: read twice, two seconds apart. */
export async function expectFramesAdvancing(page: Page, player: Locator) {
  await expect
    .poll(() => framesOf(player), { timeout: 30_000 })
    .toBeGreaterThan(0);
  const before = await framesOf(player);
  await page.waitForTimeout(2_000);
  expect(await framesOf(player)).toBeGreaterThan(before);
}

/** A video post made once by the composer, with every file it uploaded: seeded into later pages. */
export interface Prepared {
  event: ReturnType<typeof createMockRelay>["events"][number];
  files: StoredMedia[];
  /** The poster's locked keys as their browser kept them (null for an ordinary video), to open in the spec. */
  kept: string | null;
}

export async function open(
  page: Page,
  options: {
    noEncoders?: boolean;
    seed?: Prepared;
    /** More posts to seed beside the video post (newer ones show above it). */
    extra?: Prepared["event"][];
    /** Older posts of mine below the video post, so it can be scrolled away from. */
    fillers?: number;
    /** The encoders report a deep queue for 150 ms of every 400, so preparing pauses for them again and again. */
    forceHolds?: boolean;
    /** The spec answers the network's node itself (a stand-in chain installed before this). */
    ownNode?: boolean;
    /** Files the store holds from the start (for posts the spec made up rather than prepared). */
    files?: StoredMedia[];
    /** The account that is signed in; the poster's by default. */
    nsec?: string;
    /** The server's own key, as its information document names it: the pot records the page believes are signed by it. */
    serverSelf?: string;
    /** The server and file store another page already uses, so two accounts meet on one community. */
    share?: {
      relay: ReturnType<typeof createMockRelay>;
      store: ReturnType<typeof createMediaStore>;
    };
  } = {},
) {
  const relay = options.share?.relay ?? createMockRelay();
  const store = options.share?.store ?? createMediaStore(ORIGIN);
  for (const event of options.extra ?? []) relay.seed(event);
  for (const file of options.files ?? []) store.files.set(file.hash, file);
  if (options.seed) {
    relay.seed(options.seed.event);
    for (const file of options.seed.files) store.files.set(file.hash, file);
    const at = options.seed.event.created_at;
    for (let i = 0; i < (options.fillers ?? 0); i++) {
      relay.seed(
        finalizeEvent(
          {
            kind: 1,
            created_at: at - 60 * (i + 1),
            tags: [],
            content: `An older post, number ${i + 1}`,
          },
          key(ME_NSEC),
        ),
      );
    }
  }
  if (!options.ownNode)
    await page.route("http://127.0.0.1:8545/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }),
      }),
    );
  await relay.install(page);
  await page.route("**/api/join-policy", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    }),
  );
  await store.install(page);
  if (options.serverSelf)
    await page.route("**/info", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/nostr+json",
        body: JSON.stringify({
          name: "Mock server",
          investing: false,
          self: options.serverSelf,
        }),
      }),
    );
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, options.nsec ?? ME_NSEC);
  if (options.noEncoders) {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      for (const name of [
        "VideoEncoder",
        "VideoDecoder",
        "AudioEncoder",
        "AudioDecoder",
      ]) {
        delete w[name];
      }
    });
  } else {
    await page.addInitScript(countOpenThings);
  }
  if (options.forceHolds) await page.addInitScript(forceHolds);
  await page.addInitScript(watchPlayers);
  await page.goto("/?tab=everyone");
  const composer = page.getByTestId("social-composer");
  await expect(
    composer.getByRole("button", { name: "Add a video" }),
  ).toBeVisible();
  return { relay, store, composer };
}

/** Picks a file through the chooser the "Add a video" press opens, as a person does. */
export async function pickVideo(page: Page, path: string) {
  const chooser = page.waitForEvent("filechooser");
  await page
    .getByTestId("social-composer")
    .getByRole("button", { name: "Add a video" })
    .click();
  await (await chooser).setFiles(path);
}

export const myPosts = (relay: ReturnType<typeof createMockRelay>) =>
  relay.events.filter((e) => e.kind === 1 && e.pubkey === ME);

/**
 * Makes the next video private, with a free opening of `seconds`, as a person does: the checkbox, then the menu.
 * The choice applies to the video picked next.
 */
export async function makePrivate(composer: Locator, seconds: number) {
  await composer.getByTestId("social-composer-private").check();
  await composer
    .getByTestId("social-composer-private-opening")
    .selectOption(String(seconds));
}

/**
 * Prepares and posts one video through the composer, and keeps the post and every file, to seed later pages with. With
 * `privateOpening`, the video is private with that many free seconds.
 */
export async function prepareVideoPost(
  browser: Browser,
  options: { privateOpening?: number } = {},
): Promise<Prepared> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const { relay, store, composer } = await open(page);
    await composer
      .getByTestId("social-composer-input")
      .fill("A video to watch");
    if (options.privateOpening !== undefined) {
      await makePrivate(composer, options.privateOpening);
    }
    await pickVideo(page, CLIP);
    await expect(composer.getByRole("status")).toContainText(
      options.privateOpening !== undefined
        ? "Your private video is ready."
        : "Your video is ready.",
      { timeout: 150_000 },
    );
    await composer.getByTestId("social-composer-submit").click();
    await expect.poll(() => myPosts(relay).length).toBe(1);
    const kept = await page.evaluate(
      (name) => window.localStorage.getItem(name),
      `creaton.private-video.keys.${ME}`,
    );
    return { event: myPosts(relay)[0], files: [...store.files.values()], kept };
  } finally {
    await context.close();
  }
}

/** The list a video post names (its hash and length), read back from the files it uploaded. */
export function listOf(prepared: Prepared) {
  const field = prepared.event.tags
    .find((tag) => tag[0] === "imeta")
    ?.find((value) => value.startsWith("x "));
  const hash = field?.slice(2) ?? "";
  const file = prepared.files.find((f) => f.hash === hash);
  const list = parseVideoList(JSON.parse(file?.body.toString("utf8") ?? ""));
  if (!list) throw new Error("the post's list does not read");
  return { hash, bytes: file?.body.length ?? 0, list };
}
