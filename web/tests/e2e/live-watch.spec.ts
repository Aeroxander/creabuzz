import { expect, test } from "@playwright/test";

import { createMockRelay } from "./mock-relay";
import { install } from "./helpers/project-world";

/**
 * The live-video test page's option to go live on the server (docs/next-version/LIVE-VIDEO.md, step 2): it is reached by
 * its address only, offers the server beside the stand-in helper, and says in plain words why a server refused. What the
 * server does with pieces and heads is proved against a real relay by `scripts/storage-live-relay-proof.mjs`.
 */

const ME_KEY = "f1".repeat(32);

// The page is in a build made with VITE_LIVE_TEST=1 only (see the `live-video` project in playwright.config.ts).
test.skip(
  process.env.E2E_LIVE_TEST !== "1",
  "needs a build with VITE_LIVE_TEST=1 and E2E_LIVE_TEST=1",
);

test("the test page is in no menu, and offers the server as a place to go live", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  await page.goto("/");
  await expect(page.getByTestId("user-chip")).toBeVisible();
  await expect(page.locator('a[href*="live-test"]')).toHaveCount(0);

  await page.goto("/live-test");
  await expect(page.getByTestId("live-title")).toBeVisible();
  const transport = page.getByTestId("live-transport");
  await expect(transport.locator("option")).toHaveText([
    "A helper on this computer",
    "This server",
  ]);
  // The account's key is kept in this browser, so the server option is open to choose.
  await expect(transport.locator("option[value=server]")).toBeEnabled();
  await transport.selectOption("server");
  await expect(page.getByTestId("live-helper")).toHaveCount(0);
  await expect(page.getByText("only members can watch")).toBeVisible();
});

test("a server that says the person is already live is answered in plain words, and no picture starts", async ({
  page,
}) => {
  const relay = createMockRelay();
  await install(page, relay, ME_KEY);
  let starts = 0;
  await page.route("**/api/live", async (route) => {
    starts += 1;
    await route.fulfill({ status: 409, body: "already live" });
  });
  await page.goto("/live-test");
  await page.getByTestId("live-transport").selectOption("server");
  await page.getByTestId("live-go").click();
  await expect(page.getByTestId("live-creator-state")).toContainText(
    "You are already live. End that live before you start another.",
  );
  expect(starts).toBe(1);
  await expect(page.getByTestId("live-link")).toHaveCount(0);
});
