import { expect, test, type Page } from "@playwright/test";
import { getPublicKey } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import { COMMUNITY_HOST, createMockRelay } from "./mock-relay";

/**
 * Stage 1 in the contributor-only build (`VITE_CONTRIBUTOR_ONLY=1`), asserted at a desktop width and a phone width:
 * nothing about raising shows; Start has one way to start (the form, and the contributor project); a profile opens on
 * Posts and shows no payment wallet; Rooms lands on the rooms of this server, never on the communities directory; and a
 * phone shows each project as a compact row. Runs in the pilot project, which needs E2E_PILOT_BUILD=1.
 */

test.skip(
  process.env.E2E_PILOT_BUILD !== "1",
  "needs the contributor-only build: run it with E2E_PILOT_BUILD=1 and a VITE_CONTRIBUTOR_ONLY=1 build",
);

const NSEC = "57".repeat(32);
const ME = getPublicKey(
  Uint8Array.from(NSEC.match(/.{2}/g) ?? [], (b) => Number.parseInt(b, 16)),
);
const FOUNDER = "ab".repeat(32);
const ADMIN = "b".repeat(64);
const NOW = Math.floor(Date.now() / 1000);
const CHANNEL_ID = "0f0f0f0f-1111-2222-3333-444444444444";

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;

function project(d: string, name: string) {
  return {
    id: `launch-${d}`,
    pubkey: FOUNDER,
    created_at: NOW - 3_600,
    kind: 37001,
    tags: [
      ["d", d],
      ["name", name],
      ["t", "dao-launchpad"],
      ["chain", "31337"],
      ["admission", "community"],
      ["token", `0x${"5e".repeat(20)}`],
      ["treasury", `0x${"da".repeat(20)}`],
    ],
    content: JSON.stringify({
      pitch: "Open docs for everyone, written by the people who use them.",
      stage: "graduated",
      funding: {
        stance: "not-raising",
        seeking: ["contributors"],
        path: "contributors",
      },
      tokenPlan: { mode: "dao", name, symbol: "DOCS", supply: "100000" },
    }),
    sig: "sig",
  };
}

const general = {
  id: "chan-general",
  pubkey: ADMIN,
  created_at: 100,
  kind: 39000,
  tags: [
    ["d", CHANNEL_ID],
    ["name", "general"],
  ],
  content: "",
  sig: "sig",
};

const owner = {
  id: "members-owner",
  pubkey: ADMIN,
  created_at: 100,
  kind: 13534,
  tags: [["-"], ["member", ME, "owner"]],
  content: "",
  sig: "sig",
};

async function signIn(page: Page) {
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, NSEC);
}

/** A chain that answers every read with nothing, so the pages only need to render. */
async function quietChain(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "buzz.launchpad.rpc",
      `${window.location.origin}/test-rpc`,
    );
  });
  await page.route("**/test-rpc", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}") as
      | { id: number; method: string }
      | { id: number; method: string }[];
    const answer = ({ id, method }: { id: number; method: string }) => ({
      jsonrpc: "2.0",
      id,
      result:
        method === "eth_chainId"
          ? "0x7a69"
          : method === "eth_blockNumber"
            ? "0x20"
            : method === "eth_getLogs"
              ? []
              : method === "eth_getBlockByNumber"
                ? { number: "0x20", timestamp: `0x${NOW.toString(16)}` }
                : `0x${"0".repeat(64)}`,
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        Array.isArray(body) ? body.map(answer) : answer(body),
      ),
    });
  });
}

/** No page is wider than the window: a phone must not scroll sideways. */
async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const viewport of VIEWPORTS) {
  test.describe(`stage 1 at ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
    });

    test("Start has the form and the contributor project, and no second list of raise options", async ({
      page,
    }) => {
      const relay = createMockRelay();
      await relay.install(page);
      await signIn(page);
      await page.goto("/start");
      await expect(
        page.getByRole("heading", { level: 1, name: "Start a project" }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("start-go-contributor")).toBeVisible();
      await expect(page.getByTestId("start-steps")).toHaveCount(0);
      await expect(page.getByText("Other ways to start")).toHaveCount(0);
      for (const words of [
        "Raise money",
        "Share your idea",
        "pretend money",
        "Run it together",
      ]) {
        await expect(page.getByText(words, { exact: false })).toHaveCount(0);
      }
      await noSidewaysScroll(page);
    });

    test("a profile opens on Posts and shows no payment wallet", async ({
      page,
    }) => {
      const relay = createMockRelay();
      await relay.install(page);
      await signIn(page);
      await page.goto(`/u/${ME}`);
      await expect(
        page.getByRole("tab", { name: "Posts", exact: true }),
      ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
      await expect(page.getByText("Payment wallet")).toHaveCount(0);
      await expect(page.getByText("Connect payment wallet")).toHaveCount(0);
      await noSidewaysScroll(page);
    });

    test("Rooms lands on this server's rooms, never the communities directory", async ({
      page,
    }) => {
      const relay = createMockRelay();
      relay.seed(general);
      relay.seed(owner);
      await relay.install(page);
      await signIn(page);
      await page.goto("/rooms");
      await expect(page).toHaveURL(/\/rooms$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Rooms" }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("rooms-list-row")).toContainText("general");
      await expectAccessible(page, "Rooms list");
      // The server is named by its name, never by its address, and the directory is not linked from here.
      await expect(page.getByText(COMMUNITY_HOST)).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Repositories" }),
      ).toHaveCount(0);
      await expect(page.getByTestId("add-community-advanced")).toHaveCount(0);
      await noSidewaysScroll(page);
    });

    test("Discover lists each project once, with one count line that matches its heading", async ({
      page,
    }) => {
      const relay = createMockRelay();
      relay.seed(project("docs-commons", "Docs Commons"));
      await quietChain(page);
      await relay.install(page);
      await signIn(page);
      await page.goto("/discover");
      await expect(page.getByTestId("discover-launch-list")).toContainText(
        "Docs Commons",
        { timeout: 20_000 },
      );
      await expect(page.getByTestId("discover-count-line")).toHaveText(
        "1 project",
      );
      await expectAccessible(page, "Discover");
      await expect(page.getByText("Fundraising")).toHaveCount(0);
      await expect(page.getByText("View launch")).toHaveCount(0);
      await expect(page.getByTestId("discover-project-list")).toHaveCount(0);
      if (viewport.width < 640) {
        // A phone: the project is a compact row, not a full-width card.
        await expect(page.getByTestId("launch-card")).toHaveCount(0);
        await expect(page.getByTestId("discover-launch-title")).toBeVisible();
      }
      await noSidewaysScroll(page);
    });
  });
}
