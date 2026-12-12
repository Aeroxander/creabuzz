// The browser side of scripts/access-sales-proof.mjs: a page for one person (their own nostr account, their own wallet seam,
// the locks their device holds), what the creator's page does to make a sealed post, and the checks on a player: playing,
// locked, and what the key servers answered.
import { createHash } from "node:crypto";

/**
 * What a check of the proof throws when the CLAIM it checks does not hold (no picture, not locked, a wrong split). A leg that
 * broke the world on purpose counts as caught only for this kind of failure: a page that would not open, a browser that
 * crashed or a port that was taken throws something else, and that stops the proof instead of passing for a catch.
 */
export class ProofCheckFailed extends Error {
  constructor(message) {
    super(message);
    this.name = "ProofCheckFailed";
  }
}

/** A nostr secret key for each person (the app's account; a different thing from the wallet's account). */
export const nsecOf = (index) => (0x61 + index).toString(16).repeat(32);

/**
 * `window.ethereum` for one person: it answers the account, and sends everything else (`eth_sendTransaction`, `personal_sign`,
 * reads) to anvil, whose unlocked account of this address signs. This is a stand-in for a wallet: it asks nobody, so
 * "one wallet confirm" is the app's own confirm button, not a wallet's window. It keeps the hashes of what was sent.
 */
async function installWallet(page, { account, anvil, settle }) {
  // The chain's own helper mines the block after a purchase on to `safe`; the seam answers the app only once it has, so the key
  // servers (which read `safe`) never see the app's first key request too early. A real network is slower, and the app then
  // says "confirming" and offers "Try again", which the proof's player check presses.
  await page.exposeFunction("__settleChain", settle);
  await page.addInitScript(
    ({ account, anvil }) => {
      const sent = [];
      window.__sent = sent;
      const ask = async (method, params) => {
        const res = await fetch(anvil, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method,
            params: params ?? [],
          }),
        });
        const body = await res.json();
        if (body.error)
          throw { code: body.error.code, message: body.error.message };
        return body.result;
      };
      Object.defineProperty(window, "ethereum", {
        configurable: true,
        value: {
          isProofSeam: true,
          request: async ({ method, params }) => {
            if (method === "eth_requestAccounts" || method === "eth_accounts")
              return [account];
            if (method === "wallet_switchEthereumChain") return null;
            const result = await ask(method, params);
            if (method === "eth_sendTransaction") {
              sent.push(result);
              await window.__settleChain();
            }
            return result;
          },
          on() {},
          removeListener() {},
        },
      });
    },
    { account, anvil },
  );
}

/**
 * A page for one person. `locks` are the sealed headers this device holds for posts (what the creator's publish step will hand
 * out; the web app has no such step yet): `[[plan:tail, {header, box}], ...]`.
 */
export function makePages({
  H,
  browser,
  origin,
  relay,
  store,
  anvil,
  appRpc,
  who,
  serverKey,
  settle,
}) {
  const open = [];
  const names = Object.keys(who);
  return {
    async person(name, { path = "/?tab=everyone", locks = [], nsec } = {}) {
      const account = who[name];
      const context = await browser.newContext({
        baseURL: origin,
        serviceWorkers: "block",
        viewport: { width: 1100, height: 1000 },
      });
      const page = await context.newPage();
      const keyCalls = [];
      const errors = [];
      page.on("response", async (response) => {
        if (!response.url().endsWith("/v1/fetch_share")) return;
        let body = "";
        try {
          body = await response.text();
        } catch {
          // the page went away
        }
        let sent = "";
        try {
          sent =
            JSON.parse(response.request().postData() ?? "{}")
              .content_ids?.map((c) => c.slice(-8))
              .join(",") ?? "";
        } catch {
          // not JSON
        }
        keyCalls.push({
          server: new URL(response.url()).port,
          status: response.status(),
          asked: sent,
          at: Math.round(Date.now() / 1000) % 1000,
          body: body.slice(0, 160),
        });
      });
      const failed = [];
      page.on("requestfailed", (request) =>
        failed.push(`${request.method()} ${request.url().slice(0, 100)}`),
      );
      page.on("response", (response) => {
        if (
          response.status() >= 400 &&
          !response.url().endsWith("/v1/fetch_share")
        )
          failed.push(`${response.status()} ${response.url().slice(0, 100)}`);
      });
      page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
      page.on("console", (message) => {
        if (message.type() === "error")
          errors.push(message.text().slice(0, 200));
      });
      await installWallet(page, { account, anvil, settle });
      await H.install(page, relay, nsec ?? nsecOf(names.indexOf(name)));
      await store.install(page);
      await page.route("**/api/join-policy", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "{}",
        }),
      );
      await page.route("**/info", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/nostr+json",
          body: JSON.stringify({
            name: "Proof server",
            investing: false,
            self: serverKey,
          }),
        }),
      );
      // The app reads the chain through the proof's node (the build names it; the saved choice names it for the older screens).
      await page.addInitScript(
        (url) => window.localStorage.setItem("buzz.launchpad.rpc", url),
        appRpc,
      );
      if (locks.length)
        await page.addInitScript(
          ([key, value]) => {
            if (window.localStorage.getItem(key) === null)
              window.localStorage.setItem(key, value);
          },
          [`creaton.access.headers.${account}`, JSON.stringify(locks)],
        );
      await page.goto(path);
      const handle = {
        name,
        page,
        context,
        keyCalls,
        errors,
        failed,
        account,
        async close() {
          await context.close();
        },
        /** Gives this device the locks of more posts (a new post's header reaches the phone) and reloads the page. */
        async holdLocks(more) {
          await page.evaluate(
            ([key, value]) => window.localStorage.setItem(key, value),
            [`creaton.access.headers.${account}`, JSON.stringify(more)],
          );
          await page.reload();
        },
      };
      open.push(handle);
      return handle;
    },
    /** A page at the app's own address with no account, for the creator's sealing code (the key servers answer this origin). */
    async blank(path = "/__creator.html") {
      const context = await browser.newContext({
        baseURL: origin,
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      await page.goto(path);
      open.push({ close: () => context.close() });
      return page;
    },
    /** The post whose text holds `text`, as a locator for its card. */
    post(page, text) {
      return page.getByTestId("social-post").filter({ hasText: text });
    },
    async closeAll() {
      for (const handle of open) await handle.close().catch(() => {});
    },
  };
}

// ------------------------------------------------------------------------------------------------ the player
/** How many pictures the player of `card` has shown so far. */
export const framesShown = (card) =>
  card
    .getByTestId("post-video-player")
    .evaluate((video) => video.getVideoPlaybackQuality().totalVideoFrames)
    .catch(() => 0);

/**
 * The player of `card` shows pictures, and goes on showing them (read twice, a second and a half apart). Presses "Try again"
 * when the app offers it (the key servers had not yet seen the purchase), up to `retries` times, as a person does; returns how
 * many times it was pressed.
 */
export async function expectPlays(
  page,
  card,
  { retries = 12, label = "the video", timeoutMs = 60_000 } = {},
) {
  await card.scrollIntoViewIfNeeded();
  let pressed = 0;
  let pressedAt = 0;
  const until = Date.now() + timeoutMs;
  for (;;) {
    if ((await framesShown(card)) > 0) break;
    const retry = card.getByTestId("post-video-private-retry");
    if (
      pressed < retries &&
      Date.now() - pressedAt > 4000 &&
      (await retry.isVisible().catch(() => false))
    ) {
      await retry.click();
      pressed += 1;
      pressedAt = Date.now();
    }
    const play = card.getByRole("button", { name: /^Play video/ });
    if (await play.isVisible().catch(() => false))
      await play.click().catch(() => {});
    if (Date.now() > until)
      throw new ProofCheckFailed(
        `${label} showed no picture within ${Math.round(timeoutMs / 1000)} seconds`,
      );
    await page.waitForTimeout(250);
  }
  // A short video may have run to its end while the page was being read: a person presses play again, and so does this.
  const player = card.getByTestId("post-video-player");
  await player
    .evaluate((video) => {
      if (video.ended) {
        video.currentTime = 0;
        return video.play();
      }
      return undefined;
    })
    .catch(() => {});
  const before = await framesShown(card);
  await page.waitForTimeout(1500);
  const after = await framesShown(card);
  if (!(after > before))
    throw new ProofCheckFailed(
      `${label} showed a picture and then stopped (${before} then ${after})`,
    );
  return { pressed, frames: after };
}

/**
 * The post is locked: the app says so with a Buy button or a calm sentence, and the player shows no picture. `buy` says the
 * button must be there (a post for sale).
 */
export async function expectLocked(
  page,
  card,
  { buy = true, label = "the post", timeoutMs = 45_000 } = {},
) {
  await card.scrollIntoViewIfNeeded();
  const note = card.getByTestId("post-video-private");
  try {
    await note.waitFor({ state: "visible", timeout: timeoutMs });
  } catch {
    const shown = (await card.innerText().catch(() => "(no card)"))
      .replace(/\s+/g, " ")
      .slice(0, 200);
    throw new ProofCheckFailed(
      `${label} was not shown as locked (it may be playing): ${shown}`,
    );
  }
  if (buy)
    try {
      await card
        .getByTestId("post-video-buy")
        .waitFor({ state: "visible", timeout: timeoutMs });
    } catch {
      throw new ProofCheckFailed(`${label} is locked but offers no Buy button`);
    }
  await page.waitForTimeout(1200);
  const frames = await framesShown(card);
  if (frames > 0)
    throw new ProofCheckFailed(
      `${label} is locked but showed ${frames} pictures`,
    );
  return { note: (await note.innerText()).replace(/\s+/g, " ").trim() };
}

// ------------------------------------------------------------------------------------------------ the creator's page
/** In the creator's page: the three servers' keys, then a sealed video made from real pictures, sealed to the servers. */
export async function makeSealedPost(creatorPage, config) {
  return creatorPage.evaluate(async (c) => {
    const m = await import("/__creator.js");
    const infos = await Promise.all(
      c.servers.map(async (s) => (await fetch(`${s.url}/v1/service`)).json()),
    );
    const keys = infos.map((info) => m.verifyServiceInfo(info));
    if (keys.some((k) => k === null))
      throw new Error("a key server's proof of possession did not check out");
    const W = 320;
    const H = 180;
    const CLOCK = 30_000;
    const clock = new m.SegmentClock(m.segmentTicks(CLOCK));
    const frames = [];
    let failure = null;
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        frames.push({ data, duration: 1000, key: chunk.type === "key" });
      },
      error: (error) => {
        failure = error;
      },
    });
    encoder.configure({
      codec: "vp09.00.31.08",
      width: W,
      height: H,
      bitrate: 300_000,
      framerate: 30,
    });
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext("2d");
    for (let i = 0; i < c.frames; i += 1) {
      ctx.fillStyle = `hsl(${(c.hue + i * 3) % 360},70%,40%)`;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#fff";
      ctx.font = "28px sans-serif";
      ctx.fillText(c.title, 12, 40);
      ctx.fillRect((i * 5) % (W - 40), 90, 40, 40);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1e6) / 30),
      });
      encoder.encode(frame, { keyFrame: clock.next(1000) });
      frame.close();
    }
    await encoder.flush();
    encoder.close();
    if (failure) throw failure;
    const periodKey = crypto.getRandomValues(new Uint8Array(32));
    const built = await m.buildSealedVideo({
      sizes: [
        {
          track: {
            codec: "vp9",
            codecString: "vp09.00.31.08",
            width: W,
            height: H,
            timescale: CLOCK,
          },
          framesPerSecond: 30,
          frames,
        },
      ],
      seal: {
        plan: c.plan,
        ...(c.period === undefined ? { item: c.item } : { period: c.period }),
        periodKey,
        clearSegments: 0,
      },
    });
    const sealInput = {
      chainId: c.chainId,
      access: c.sales,
      plan: m.bytesFromHex(c.plan),
      servers: keys,
      threshold: 2,
      periodKey,
    };
    const sealed =
      c.period === undefined
        ? await m.sealItemKey({ ...sealInput, item: c.item })
        : await m.sealPeriodKey({ ...sealInput, period: c.period });
    const files = built.files.map((file) => ({
      hash: file.part.hash,
      what: file.what,
      body: m.toBase64(m.joinPieces(file.pieces)),
    }));
    return {
      files,
      listHash: built.listPart.hash,
      width: W,
      height: H,
      keys: keys.length,
      lock: { header: sealed.headerBase64, box: m.toBase64(sealed.box) },
    };
  }, config);
}

/** The sha256 of bytes, as hex (what the media store names a file by). */
export const sha256 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

// ------------------------------------------------------------------------------------------------ the buy sheet
/** "1,000.00" or "3.1635" as the sheet writes an amount, in the dollar's smallest unit (the sheet's text is exact). */
export function parseAmount(text) {
  const m = /^([\d,]+)\.(\d+)$/.exec(text.trim());
  if (!m) throw new Error(`not an amount: ${text}`);
  return (
    BigInt(m[1].replace(/,/g, "")) * 1_000_000n + BigInt(m[2].padEnd(6, "0"))
  );
}

/** Presses the Buy button of a locked post and waits for the sheet and its fee table. */
export async function openSheet(page, card) {
  await card.scrollIntoViewIfNeeded();
  const buy = card.getByTestId("post-video-buy");
  await page.waitForFunction(
    (el) => el && !el.disabled,
    await buy.elementHandle(),
    { timeout: 30_000 },
  );
  await buy.click();
  const sheet = page.getByTestId("buy-sheet");
  await sheet.waitFor({ timeout: 15_000 });
  await sheet.getByTestId("buy-split").waitFor({ timeout: 30_000 });
  return sheet;
}

/** The fee table the sheet shows: each row's amount by its label, in the dollar's smallest unit. */
export async function splitShown(sheet) {
  const rows = {};
  const trs = sheet.getByTestId("buy-split").locator("tbody tr");
  for (let i = 0; i < (await trs.count()); i += 1) {
    const label = (await trs.nth(i).locator("th").innerText()).trim();
    rows[label] = parseAmount(await trs.nth(i).locator("td").innerText());
  }
  return rows;
}

/** Presses the sheet's one confirm and waits for the sheet to close; says what the sheet said if it does not. */
export async function confirmSheet(sheet) {
  await sheet.getByTestId("pot-dialog-confirm").click();
  try {
    await sheet.waitFor({ state: "hidden", timeout: 60_000 });
  } catch {
    throw new Error(
      `the sheet did not close after the confirm: ${(await sheet.innerText()).replace(/\s+/g, " ").slice(0, 300)}`,
    );
  }
}
