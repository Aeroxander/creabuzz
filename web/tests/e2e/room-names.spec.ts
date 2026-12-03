import { expect, type Page, test } from "@playwright/test";

import { COMMUNITY_HOST, createMockRelay } from "./mock-relay";

/**
 * A chat room as a reader sees it: the room list is titled "Rooms" rather than by the server's address; every person who
 * wrote a message is named from their profile (never "Someone" while a name is on record); and on a phone the author
 * line sits on the message, with the actions behind a More button instead of a toolbar that holds its place.
 */

const NSEC = "77".repeat(32);
const CHANNEL_ID = "0f0f0f0f-1111-2222-3333-555555555555";
const AVA = "a0".repeat(32);
const BEN = "b0".repeat(32);
const CY = "c0".repeat(32);
const DEE = "d0".repeat(32);
const NO_PROFILE = "e0".repeat(32);
const now = () => Math.floor(Date.now() / 1000);

function profile(
  pubkey: string,
  body: Record<string, string>,
  createdAt = 100,
) {
  return {
    id: `profile-${pubkey.slice(0, 6)}`,
    pubkey,
    created_at: createdAt,
    kind: 0,
    tags: [],
    content: JSON.stringify(body),
    sig: "sig",
  };
}

function room() {
  const relay = createMockRelay();
  relay.seed({
    id: "room-meta",
    pubkey: "9".repeat(64),
    kind: 39000,
    created_at: 100,
    tags: [
      ["d", CHANNEL_ID],
      ["name", "general"],
    ],
    content: "",
    sig: "sig",
  });
  relay.seed(profile(AVA, { display_name: "Ava Stone" }));
  relay.seed(profile(BEN, { name: "ben" }));
  relay.seed(profile(CY, { nip05: "cy@alpha.example.com" }));
  relay.seed(profile(DEE, { display_name: "Dee Reed" }));
  // NO_PROFILE has no kind-0 at all: that one is "Someone" on purpose.
  const messages = [
    [
      "m-ava",
      AVA,
      "Morning! Anyone else testing the new upload flow?",
      undefined,
    ],
    ["m-ben", BEN, "Yes, it is much faster now.", undefined],
    ["m-cy", CY, "Files over 50 MB still time out for me.", undefined],
    ["m-dee", DEE, "Try the smaller batch first.", "m-cy"],
    ["m-none", NO_PROFILE, "Demo night is Thursday at 7.", undefined],
  ] as const;
  messages.forEach(([id, pubkey, text, parent], index) => {
    relay.seed({
      id,
      pubkey,
      kind: 9,
      created_at: now() - 600 + index * 60,
      tags: parent
        ? [
            ["h", CHANNEL_ID],
            ["e", parent],
          ]
        : [["h", CHANNEL_ID]],
      content: text,
      sig: "sig",
    });
  });
  return relay;
}

async function openRoom(page: Page) {
  const relay = room();
  await relay.install(page);
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, NSEC);
  await page.goto(`/c/${COMMUNITY_HOST}?channel=${CHANNEL_ID}`);
  await page.getByTestId("content-pane").waitFor();
  await expect(page.getByText("Morning! Anyone else testing")).toBeVisible({
    timeout: 20_000,
  });
}

test("a room names every author from their profile, and says Someone only for a person with no name on record", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  const rows = page.getByTestId("message-row");
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: "Morning! Anyone" })).toContainText(
    "Ava Stone",
  );
  await expect(
    rows.filter({ hasText: "Yes, it is much faster" }),
  ).toContainText("ben");
  await expect(rows.filter({ hasText: "Files over 50 MB" })).toContainText(
    "cy@alpha.example.com",
  );
  // A reply is named too, not only the root posts.
  await expect(rows.filter({ hasText: "Try the smaller batch" })).toContainText(
    "Dee Reed",
  );
  await expect(
    rows.filter({ hasText: "Demo night is Thursday" }),
  ).toContainText("Someone");
  await expect(page.getByText("Someone")).toHaveCount(1);
});

test("the room list is titled Rooms, not by the server's address", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRoom(page);
  const header = page.getByTestId("community-name-header");
  await expect(header).toContainText("Rooms");
  await expect(header).not.toContainText("127.0.0.1");
});

test("on a phone the author line sits on the message, and the actions wait behind a More button", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openRoom(page);
  const row = page
    .getByTestId("message-row")
    .filter({ hasText: "Yes, it is much faster" });
  const author = row.getByText("ben", { exact: true });
  const body = row.getByText("Yes, it is much faster now.");
  const [authorBox, bodyBox] = await Promise.all([
    author.boundingBox(),
    body.boundingBox(),
  ]);
  expect(authorBox).not.toBeNull();
  expect(bodyBox).not.toBeNull();
  // The body starts right under the author line, not after a row of hidden actions. The list scrolls to its newest
  // message after it loads, so the gap is read once the list has stopped moving.
  await expect
    .poll(async () => {
      const [author, body] = await Promise.all([
        row.getByText("ben", { exact: true }).boundingBox(),
        row.getByText("Yes, it is much faster now.").boundingBox(),
      ]);
      return (body?.y ?? 0) - ((author?.y ?? 0) + (author?.height ?? 0));
    })
    .toBeLessThan(24);
  // The closed actions float over the message's top corner and take no taps: the body's top-right corner, where the
  // card would sit, is still the body text (a hit on the card's wrapper would swallow taps on the first lines).
  const topRightIsBody = await body.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.right - 6, rect.top + 6);
    return hit !== null && el.contains(hit);
  });
  expect(topRightIsBody).toBe(true);
  // The actions are closed, and their More button has a 44px touch target.
  const bar = row.getByTestId("message-actions");
  await expect(bar).toHaveCSS("opacity", "0");
  // Closed on a touch screen, the buttons are out of the accessibility tree and out of Tab order, not just faded.
  await expect(row.getByTestId("copy-message")).toBeHidden();
  const toggle = row.getByTestId("message-actions-toggle");
  const toggleBox = await toggle.boundingBox();
  expect(toggleBox?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(toggleBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  // A tap on the message itself does not open the card: nothing here is sticky on a touch screen.
  await body.tap();
  await expect(bar).toHaveCSS("opacity", "0");
  await expect(row.getByTestId("copy-message")).toBeHidden();
  // A tap opens them, and a tap anywhere else closes them again.
  await toggle.tap();
  await expect(bar).toHaveCSS("opacity", "1");
  await expect(row.getByTestId("copy-message")).toBeVisible();
  await expect(row.getByTestId("reply-button")).toBeInViewport();
  await page.getByRole("heading", { name: "general" }).tap();
  await expect(bar).toHaveCSS("opacity", "0");
  await expect(row.getByTestId("copy-message")).toBeHidden();
  await context.close();
});

test("a busy room names every author, not only the first batch of them", async ({
  page,
}) => {
  const relay = room();
  // The first page of history holds 50 messages; the older page takes the room past the first batch of authors.
  const people = 80;
  for (let i = 0; i < people; i += 1) {
    const pubkey = i.toString(16).padStart(2, "0").repeat(32);
    relay.seed(profile(pubkey, { display_name: `Person ${i}` }));
    relay.seed({
      id: `busy-${i}`,
      pubkey,
      kind: 9,
      created_at: now() - 3000 + i,
      tags: [["h", CHANNEL_ID]],
      content: `Message ${i}`,
      sig: "sig",
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await relay.install(page);
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, NSEC);
  await page.goto(`/c/${COMMUNITY_HOST}?channel=${CHANNEL_ID}`);
  await page.getByTestId("content-pane").waitFor();
  await expect(page.getByText("Message 79")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("load-older-messages").click();
  await expect(page.getByText("Message 0", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  for (const i of [79, 40, 0]) {
    await expect(
      page.getByTestId("message-row").filter({ hasText: `Message ${i}` }),
    ).toContainText(`Person ${i}`);
  }
  // The base room's own no-name author is in this room too; the busy rows are the ones that must all have a name.
  await expect(
    page
      .getByTestId("message-row")
      .filter({ hasText: "Message " })
      .getByText("Someone"),
  ).toHaveCount(0);
});
