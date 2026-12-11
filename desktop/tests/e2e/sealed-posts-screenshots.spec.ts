import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { waitForAnimations } from "../helpers/animations";
import { installMockBridge } from "../helpers/bridge";

// creabuzz: Pulse "Paid" tab. The mock bridge seeds three sealed posts
// (src/testing/e2eBridgeSealed.ts): a locked one by Alice, one by Bob that
// is paid but not final on chain yet, and one by the mock user.

const SHOTS = "test-results/sealed-posts";

async function openPaidTab(page: Page) {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("open-pulse-view").click();
  await page.getByTestId("pulse-tab-paid").click();
  await expect(page.getByTestId("sealed-panel")).toBeVisible();
  await expect(page.getByTestId("sealed-post")).toHaveCount(3);
}

function postByText(page: Page, text: string): Locator {
  return page.getByTestId("sealed-post").filter({ hasText: text });
}

test.describe("sealed posts", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("locked, settling and own posts, then buy and unlock", async ({
    page,
  }) => {
    await openPaidTab(page);

    const alice = postByText(page, "Tour wrap-up");
    const bob = postByText(page, "Early access");
    const own = postByText(page, "Studio diary");

    // Locked: price on the button, key servers named.
    const buy = alice.getByTestId("sealed-buy");
    await expect(buy).toHaveText(/Unlock for 5\.00 USDC/);
    await expect(alice.getByTestId("sealed-key-servers")).toHaveText(
      /any 2 of Creabuzz, Atlas Storage and Kite Labs/,
    );
    // Paid but not final yet.
    await expect(bob).toContainText("Waiting for it to be final");
    // Own post: unlocked from the local copy.
    await expect(own.getByTestId("sealed-unlocked")).toContainText(
      "Stems for the bridge",
    );
    await waitForAnimations(page);
    await page
      .getByTestId("sealed-panel")
      .screenshot({ path: `${SHOTS}/01-paid-tab.png` });

    // Buy → paying.
    await buy.click();
    await expect(alice).toContainText("Paying");
    await waitForAnimations(page);
    await alice.screenshot({ path: `${SHOTS}/02-paying.png` });

    // Payment final → keys fetched automatically → unlocked.
    await expect(alice).toContainText("Collecting keys from 2 of 3");
    await alice.screenshot({ path: `${SHOTS}/03-collecting-keys.png` });
    await expect(alice.getByTestId("sealed-unlocked")).toContainText(
      "Full tour notes",
      { timeout: 10_000 },
    );
    await waitForAnimations(page);
    await alice.screenshot({ path: `${SHOTS}/04-unlocked.png` });
  });

  test("composer", async ({ page }) => {
    await openPaidTab(page);
    await page.getByTestId("sealed-compose-open").click();
    const composer = page.getByTestId("sealed-composer");
    await composer
      .getByLabel("Public teaser")
      .fill("Behind the scenes of the video shoot.");
    await composer
      .getByLabel("Paid content")
      .fill("## Shot list\n\n1. Rooftop at golden hour\n2. Studio B");
    await expect(composer).toContainText(
      "any 2 of Creabuzz, Atlas Storage and Kite Labs",
    );
    await waitForAnimations(page);
    await composer.screenshot({ path: `${SHOTS}/05-composer.png` });
  });
});
