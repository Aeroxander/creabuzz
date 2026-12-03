import { expect, type Page, test } from "@playwright/test";
import { getPublicKey } from "nostr-tools/pure";

import { createMockRelay } from "./mock-relay";

/**
 * The project page's audit fixes (launch layout), at a desktop and a phone size.
 *
 * - The tabs are on the first screen: the header and the week's strip come first, the rest of the cards are in the
 *   Overview, so the tab row starts above the fold at 1440 x 900 and at 390 x 844.
 * - The tab row wraps on a phone rather than scrolling under an edge fade, so no tab is clipped.
 * - The back link says "Projects" (to the projects list), never "Launchpad".
 * - "Buyers acquire ownership only" is not shown on a project that does not sell Shares.
 */

const NSEC = "6".repeat(64);
const ME = getPublicKey(Uint8Array.from(Buffer.from(NSEC, "hex")));

const SIZES = [
  { name: "desktop 1440", width: 1440, height: 900 },
  { name: "phone 390", width: 390, height: 844 },
] as const;

function projectRecord() {
  return {
    id: "a".repeat(64),
    pubkey: ME,
    created_at: 100,
    kind: 37001,
    tags: [
      ["d", "docs-commons"],
      ["name", "Docs Commons"],
      ["t", "dao-launchpad"],
      ["admission", "community"],
      ["chain", "31337"],
    ],
    content: JSON.stringify({
      pitch: "Open docs for everyone, written by the people who use them.",
      stage: "draft",
      funding: {
        stance: "not-raising",
        seeking: ["contributors"],
        path: "contributors",
      },
    }),
    sig: "sig",
  };
}

/** A chain that knows only its id and height, enough for the project page to load. */
async function installChain(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "buzz.launchpad.rpc",
      `${window.location.origin}/test-rpc`,
    );
  });
  await page.route("**/test-rpc", async (route) => {
    const { id, method } = JSON.parse(route.request().postData() ?? "{}") as {
      id: number;
      method: string;
    };
    const reply = (body: Record<string, unknown>) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id, ...body }),
      });
    if (method === "eth_chainId") return reply({ result: "0x7a69" });
    if (method === "eth_blockNumber") return reply({ result: "0x20" });
    if (method === "eth_getLogs") return reply({ result: [] });
    return reply({ error: { code: -32000, message: "not stubbed" } });
  });
}

for (const size of SIZES) {
  test(`the tabs are on the first screen, unclipped, at ${size.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const relay = createMockRelay();
    relay.seed(projectRecord());
    await relay.install(page);
    await installChain(page);
    await page.goto(`/launchpad/docs-commons?author=${ME}`);

    await expect(page.getByTestId("launch-hero")).toBeVisible({
      timeout: 30_000,
    });
    const tabs = page.getByRole("tablist", { name: /sections/ });
    await expect(tabs).toBeVisible();
    // The tab row starts inside the first screen, so a reader sees the sections without scrolling.
    const box = await tabs.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(size.height);
    // Nothing is cut off at the edge of the row: it wraps on a phone, and only a wider screen scrolls it.
    const clipped = await tabs.evaluate(
      (el) => el.scrollWidth > el.clientWidth + 1,
    );
    expect(clipped).toBe(false);

    // The back link says where it goes, in the same words the top bar uses.
    const back = page.getByRole("link", { name: "Projects" }).first();
    await expect(back).toHaveAttribute("href", "/discover");
    await expect(page.getByRole("link", { name: "Launchpad" })).toHaveCount(0);

    // A project that does not sell Shares says nothing about buying them.
    await expect(page.getByTestId("ownership-only-note")).toHaveCount(0);
    await expect(page.getByTestId("launch-hero-stats")).toHaveCount(0);
  });
}
