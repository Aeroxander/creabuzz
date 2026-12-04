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

  // The worker installs (it keeps the shell) and takes this first page over without a reload.
  const script = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL ?? null;
  });
  expect(script).toMatch(/\/sw\.js$/);
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);

  // The scripts and styles this first page loaded came before the worker, yet the worker keeps them: an app installed
  // on a home screen is opened once, then later offline, with no second online load between.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const files = [
          ...document.querySelectorAll<HTMLScriptElement>("script[src]"),
        ]
          .map((script) => script.src)
          .concat(
            [
              ...document.querySelectorAll<HTMLLinkElement>(
                'link[rel="stylesheet"], link[rel="modulepreload"]',
              ),
            ].map((link) => link.href),
          )
          .filter((url) => new URL(url).pathname.startsWith("/assets/"));
        const missing = [];
        for (const url of files)
          if (!(await caches.match(url))) missing.push(url);
        return missing;
      }),
    )
    .toEqual([]);

  // No network: the kept page and its files open the app.
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveTitle(/Creaton/);
  // The page itself, not its error card: a missing script shows "This page hit a problem" inside a full #root.
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await expect(page.getByText("This page hit a problem")).toHaveCount(0);
  await context.setOffline(false);
});
