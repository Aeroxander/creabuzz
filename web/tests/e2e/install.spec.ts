import { expect, test } from "@playwright/test";

import { install } from "./helpers/project-world";
import { createMockRelay } from "./mock-relay";

/**
 * The web app installs on a home screen and opens without a network: the page names a manifest whose icons are served,
 * the built app registers /sw.js, the worker takes the page over, and with the network gone a reload still opens the
 * app. The other mocked specs block workers (playwright.config.ts); this one lets the real one run.
 */
test.use({ serviceWorkers: "allow" });

test("the app installs and opens offline", async ({ page, context }) => {
  const relay = createMockRelay();
  await install(page, relay, null);
  await page.goto("/");
  await expect(page.locator("#root")).not.toBeEmpty();

  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/assets/manifest.webmanifest");
  const manifest = await (await page.request.get(href as string)).json();
  expect(manifest).toMatchObject({
    name: "Creaton",
    start_url: "/",
    display: "standalone",
  });
  for (const icon of manifest.icons as { src: string }[]) {
    const response = await page.request.get(icon.src);
    expect(response.ok(), icon.src).toBe(true);
  }

  // The worker installs (it keeps the shell), then controls the page from the next load on.
  const script = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? null;
  });
  expect(script).toMatch(/\/sw\.js$/);
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
  await expect(page.locator("#root")).not.toBeEmpty();

  // No network: the kept page and its files open the app.
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveTitle(/Creaton/);
  await expect(page.locator("#root")).not.toBeEmpty();
  await context.setOffline(false);
});
