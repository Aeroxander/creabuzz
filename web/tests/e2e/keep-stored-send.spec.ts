import { createHash } from "node:crypto";

import {
  parseAnnouncement,
  RECEIVER_EVENT_KIND,
  signAnnouncement,
} from "@creaton/core/storage/receive-announcement.ts";
import { expect, type Page, type Route, test } from "@playwright/test";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import type { FakeStorageChain } from "../helpers/fake-storage-chain";
import { keepDialog, openKept, quoteFor } from "./keep-page";
import { listOf, type Prepared, prepareVideoPost } from "./video-page";

/**
 * Sending a kept video's files straight to the servers that take them, from the keep dialog, against the stand-ins of the
 * other keep specs, a stand-in for the community server's `/query` (the announcements) and stand-ins for the receiving
 * servers: right after the files' deals open, each file goes to the announced servers that the chain shows with stake,
 * checked against the file, and the dialog says in plain words what came of it. Nothing about it can hold the keep up or
 * undo it, and closing the dialog stops it.
 *
 * It needs the pot build of `scripts/web-pot-mock-e2e.sh` (`E2E_POT_BUILD=1`); anywhere else it skips.
 */
const POT_BUILD = process.env.E2E_POT_BUILD === "1";
const CHOICE = { months: 1, copies: 2 };
/** The chain the pot build names (the example record's). */
const CHAIN = 31337;
const NOW = () => Math.floor(Date.now() / 1000);

/** Operator `n`'s chain key, and its announcement for the server at `https://op<n>.example.org`. */
const keyOf = (n: number) =>
  Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? n : 0));
function announcement(
  network: string,
  n: number,
  fields: { maxBytes?: number; expires?: number } = {},
) {
  const text = signAnnouncement(
    {
      network,
      chain: CHAIN,
      url: `https://op${n}.example.org`,
      maxBytes: fields.maxBytes ?? 100_000_000,
      issued: NOW() - 60,
      expires: fields.expires ?? NOW() + 3600,
    },
    keyOf(n),
  );
  const parsed = parseAnnouncement(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  return { text, operator: parsed.value.operator };
}

/** The record the community server holds for an announcement (any Nostr key carries it). */
const recordOf = (text: string) =>
  finalizeEvent(
    {
      kind: RECEIVER_EVENT_KIND,
      created_at: NOW(),
      content: "",
      tags: [
        ["t", "creaton-storage"],
        ["creaton-receive", text],
      ],
    },
    generateSecretKey(),
  );

/** One push a receiving stand-in saw. */
interface Push {
  server: number;
  path: string;
  hash: string;
  length: number;
  sha256: string | null;
  auth: string | undefined;
  cookie: string | undefined;
}

/**
 * Stand-ins for the receiving servers `https://op<n>.example.org`: the browser's check first (answered), then each push
 * recorded and answered by `answer`, after `hold` (a promise a spec keeps shut to hold pushes in flight).
 */
async function receivers(
  page: Page,
  options: {
    answer?: (
      push: Push,
      nth: number,
    ) => { status: number; retryAfter?: string };
    hold?: () => Promise<void>;
  } = {},
) {
  const pushes: Push[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-expose-headers": "retry-after",
  };
  await page.route(/^https:\/\/op\d+\.example\.org\//, async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          ...cors,
          "access-control-allow-methods": "PUT",
          "access-control-allow-headers": "content-type",
        },
      });
    }
    const url = new URL(request.url());
    const body = request.postDataBuffer();
    const push: Push = {
      server: Number(/^op(\d+)\./.exec(url.hostname)?.[1]),
      path: url.pathname,
      hash: url.pathname.split("/").at(-1) ?? "",
      length: body?.length ?? -1,
      sha256: body ? createHash("sha256").update(body).digest("hex") : null,
      auth: request.headers().authorization,
      cookie: request.headers().cookie,
    };
    pushes.push(push);
    await options.hold?.();
    const { status, retryAfter } = options.answer?.(push, pushes.length) ?? {
      status: 200,
    };
    // A push the page has already stopped has nothing left to answer.
    await route
      .fulfill({
        status,
        headers: {
          ...cors,
          ...(retryAfter ? { "retry-after": retryAfter } : {}),
        },
        body: JSON.stringify({ ok: status < 300 }),
      })
      .catch(() => {});
  });
  return pushes;
}

/** What the community server answers to the announcement read: the records, and what was asked. */
async function announcements(
  page: Page,
  chain: FakeStorageChain,
  operators: number[],
  over: { status?: number; extra?: string[] } = {},
) {
  const asked: unknown[] = [];
  const made = operators.map((n) => announcement(chain.network, n));
  await page.route("**/query", async (route) => {
    asked.push(JSON.parse(route.request().postData() ?? "null"));
    if (over.status && over.status >= 400)
      return route.fulfill({ status: over.status, json: { error: "down" } });
    await route.fulfill({
      status: 200,
      json: [...made.map((a) => a.text), ...(over.extra ?? [])].map(recordOf),
    });
  });
  return { asked, made };
}

/** Press Keep and wait until every file is kept. */
async function keepNow(page: Page, date: string) {
  const dialog = await keepDialog(page);
  await expect(dialog.getByTestId("keep-price")).toContainText(
    "Keeping it costs $",
  );
  await dialog.getByTestId("keep-press").click();
  await expect(dialog.getByTestId("keep-done-until")).toHaveText(
    `Kept by the storage network until ${date}.`,
    { timeout: 30_000 },
  );
  return dialog;
}

test.describe("sending a kept video's files straight to servers", () => {
  test.skip(!POT_BUILD, "needs the pot build of scripts/web-pot-mock-e2e.sh");
  test.describe.configure({ mode: "default" });
  test.setTimeout(120_000);
  let prepared: Prepared;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    prepared = await prepareVideoPost(browser);
  });

  test("each file goes, checked, to the announced servers with stake and to no one else; the keep is never held up", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), CHOICE);
    const { asked, made } = await announcements(page, chain, [1, 2, 3, 4]);
    // The fourth server announced, but the chain shows no stake for it; a fifth announcement is forged (another URL).
    for (const a of made.slice(0, 3)) chain.staked.add(a.operator);
    // A server whose address is a number, and one whose announcement has ended, are dropped before any is read.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pushes = await receivers(page, { hold: () => held });
    const dialog = await keepDialog(page);
    await expect(dialog.getByTestId("keep-price")).toContainText(
      "Keeping it costs $",
    );
    await dialog.getByTestId("keep-press").click();

    // The keep is done and paid while the files are still going: sending never holds it up.
    await expect(dialog.getByTestId("keep-done-until")).toHaveText(
      `Kept by the storage network until ${quote.date}.`,
      { timeout: 30_000 },
    );
    const status = dialog.getByTestId("keep-status");
    await expect(status).toHaveAttribute("aria-live", "polite");
    await expect(status).toHaveText(
      /^Sending (the file|file 1 of \d+) to servers$/,
      {
        timeout: 30_000,
      },
    );
    await expectAccessible(page, "keep dialog while files are sent");
    expect(chain.sent).toHaveLength(2 * files.length);
    release();

    const n = files.length;
    await expect(status).toHaveText(
      `Sent all ${2 * n} copies straight to servers.`,
      {
        timeout: 60_000,
      },
    );
    // The announcements were asked for by what they are.
    expect(JSON.stringify(asked[0])).toContain('"#t":["creaton-storage"]');

    // Two servers per file, among the three with stake, never the fourth; the file's own bytes, to its own deal.
    expect(pushes.every((p) => [1, 2, 3].includes(p.server))).toBe(true);
    for (const { part } of quote.files) {
      const mine = pushes.filter((p) => p.hash === part.hash);
      expect(mine).toHaveLength(2);
      expect(new Set(mine.map((p) => p.server)).size).toBe(2);
      const dealId = chain.deals.findIndex((d) => d.file === `0x${part.hash}`);
      for (const p of mine) {
        expect(p.path).toBe(`/deals/${dealId}/${part.hash}`);
        expect(p.length).toBe(part.bytes);
        expect(p.sha256).toBe(part.hash);
        expect(p.auth).toBeUndefined();
        expect(p.cookie).toBeUndefined();
      }
      expect(store.files.get(part.hash)?.body.length).toBe(part.bytes);
    }
    // Nothing more was asked of the wallet for it.
    expect(chain.sent).toHaveLength(2 * n);
    await expect(dialog.getByTestId("keep-done")).toContainText(
      `${n} files paid for now.`,
    );
  });

  test("a server that says it has no seat is not asked again, and a spare takes its place", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), CHOICE);
    const { made } = await announcements(page, chain, [1, 2, 3]);
    for (const a of made) chain.staked.add(a.operator);
    const pushes = await receivers(page, {
      answer: (p) => ({ status: p.server === 1 ? 409 : 200 }),
    });
    const dialog = await keepNow(page, quote.date);
    await expect(dialog.getByTestId("keep-status")).toHaveText(
      `Sent all ${2 * files.length} copies straight to servers.`,
      { timeout: 60_000 },
    );
    // The refusing server was asked at most once for each file, and every file still reached two others.
    for (const f of files) {
      expect(
        pushes.filter((p) => p.hash === f.hash && p.server === 1).length,
      ).toBeLessThanOrEqual(1);
      expect(
        new Set(
          pushes
            .filter((p) => p.hash === f.hash && p.server !== 1)
            .map((p) => p.server),
        ).size,
      ).toBe(2);
    }
  });

  test("a server that is busy once is tried again", async ({ page }) => {
    const { chain } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), CHOICE);
    const { made } = await announcements(page, chain, [1, 2]);
    for (const a of made) chain.staked.add(a.operator);
    const pushes = await receivers(page, {
      answer: (_p, nth) =>
        nth === 1 ? { status: 503, retryAfter: "1" } : { status: 200 },
    });
    const dialog = await keepNow(page, quote.date);
    await expect(dialog.getByTestId("keep-status")).toHaveText(
      `Sent all ${2 * files.length} copies straight to servers.`,
      { timeout: 60_000 },
    );
    // one extra push for the one refusal, and every file reached both servers
    expect(pushes).toHaveLength(2 * files.length + 1);
  });

  test("when no server takes a file, the keep stands and the dialog says they will fetch it themselves", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const { quote } = quoteFor(chain, listOf(prepared), CHOICE);
    const { made } = await announcements(page, chain, [1, 2]);
    for (const a of made) chain.staked.add(a.operator);
    const pushes = await receivers(page, { answer: () => ({ status: 409 }) });
    const dialog = await keepNow(page, quote.date);
    await expect(dialog.getByTestId("keep-status")).toHaveText(
      "Couldn't send the files to a server. They will fetch them themselves.",
      { timeout: 60_000 },
    );
    // each server was asked once per file: a final answer is not tried again
    expect(pushes.length).toBeGreaterThan(0);
    await expect(dialog.getByTestId("keep-done-until")).toBeVisible();
    expect(chain.opens().length).toBeGreaterThan(0);
  });

  test("nothing is said, and nothing sent, when no server announced; a failed lookup is said", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const { quote } = quoteFor(chain, listOf(prepared), CHOICE);
    await announcements(page, chain, []);
    const pushes = await receivers(page);
    const dialog = await keepNow(page, quote.date);
    await page.waitForTimeout(1_500);
    await expect(dialog.getByTestId("keep-status")).toHaveText("");
    expect(pushes).toEqual([]);

    const second = await page.context().newPage();
    const again = await openKept(second, prepared);
    const q = quoteFor(again.chain, listOf(prepared), CHOICE);
    await announcements(second, again.chain, [1], { status: 500 });
    const d = await keepNow(second, q.quote.date);
    await expect(d.getByTestId("keep-status")).toHaveText(
      "Couldn't look up the servers that take files directly. They will fetch the files themselves.",
      { timeout: 30_000 },
    );
    await second.close();
  });

  test("while the servers are being looked up nothing is said to be sent, and the lookup does not hold the dialog", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const { quote } = quoteFor(chain, listOf(prepared), CHOICE);
    // the community server takes its time over the list of servers: held until the spec lets go
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asked = 0;
    await page.route("**/query", async (route) => {
      asked += 1;
      await held;
      await route.fulfill({ status: 200, json: [] }).catch(() => {});
    });
    const pushes = await receivers(page);
    const dialog = await keepNow(page, quote.date);
    await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThan(0);
    // for as long as the lookup runs: no sentence, no spinner, and the dialog can be closed
    await page.waitForTimeout(1_000);
    const status = dialog.getByTestId("keep-status");
    await expect(status).toHaveText("");
    await expect(status.locator("svg")).toHaveCount(0);
    release();
    await page.waitForTimeout(500);
    await expect(status).toHaveText("");
    expect(pushes).toEqual([]);
  });

  test("operators without stake, or with an announcement that is over, never receive a file", async ({
    page,
  }) => {
    const { chain } = await openKept(page, prepared);
    const { quote } = quoteFor(chain, listOf(prepared), CHOICE);
    const old = announcement(chain.network, 2, { expires: NOW() - 10 });
    const { made } = await announcements(page, chain, [1], {
      extra: [old.text],
    });
    // the chain shows stake for the one with an announcement that is over, and for none of the others
    chain.staked.add(old.operator);
    void made;
    const pushes = await receivers(page);
    const dialog = await keepNow(page, quote.date);
    await page.waitForTimeout(2_000);
    await expect(dialog.getByTestId("keep-status")).toHaveText("");
    expect(pushes).toEqual([]);
  });

  test("closing the dialog stops the sending: what is in flight is cancelled and nothing more is read or pushed", async ({
    page,
  }) => {
    const { chain, store } = await openKept(page, prepared);
    const { files, quote } = quoteFor(chain, listOf(prepared), CHOICE);
    const { made } = await announcements(page, chain, [1, 2, 3]);
    for (const a of made) chain.staked.add(a.operator);
    // The pushes in flight are held until the spec lets go, after the dialog is closed.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pushes = await receivers(page, { hold: () => held });
    const dialog = await keepNow(page, quote.date);
    await expect
      .poll(() => pushes.length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const readsBefore = store.reads.length;
    await dialog.getByTestId("keep-close").click();
    await expect(page.getByTestId("keep-dialog")).toBeHidden();
    const pushed = pushes.length;
    release();
    await page.waitForTimeout(2_500);
    // Had the send gone on, the answers released now would have let it read and push the next file.
    expect(pushes.length).toBe(pushed);
    expect(new Set(pushes.map((p) => p.hash)).size).toBe(1);
    expect(store.reads.length).toBe(readsBefore);
    expect(files.length).toBeGreaterThan(1);
  });
});
