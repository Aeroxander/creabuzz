import { defineConfig, devices } from "@playwright/test";

/**
 * Runs the web client against a **real relay**.
 *
 * Unlike the default suite (which mocks the relay), this needs a relay serving
 * the built client, with a seeded community and the documented dev test
 * identity. See `web/tests/e2e-real/README.md` for the setup, and
 * `pnpm test:e2e:real`.
 */
export default defineConfig({
  testDir: "./tests/e2e-real",
  timeout: 60_000,
  workers: 1,
  /**
   * One retry: the fixture relay rate-limits writes per identity, so a suite that
   * posts several messages in a row can have one refused — a property of the
   * shared, stateful relay rather than of the client. Each test passes in
   * isolation; the retry keeps the run honest without hiding a real failure,
   * because a broken client fails both attempts.
   */
  retries: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.BUZZ_REAL_RELAY_URL ?? "http://localhost:3199",
    // The built app registers a service worker (public/sw.js); these specs test the server, not the offline shell, so
    // each page talks to the network directly, as the mocked specs do.
    serviceWorkers: "block",
    ...devices["Desktop Chrome"],
    // The same escape hatch the other configs have: a machine whose Chromium is
    // older than the pinned build, or whose sandbox needs GPU-less headless
    // (PW_CHROMIUM_EXTRA_ARGS). Without it this suite launches the pinned
    // browser, which dies before the first page on such a host.
    ...(process.env.PW_CHROMIUM_PATH
      ? {
          launchOptions: {
            executablePath: process.env.PW_CHROMIUM_PATH,
            args: [
              "--no-sandbox",
              ...(process.env.PW_CHROMIUM_EXTRA_ARGS?.split(" ") ?? []),
            ],
          },
        }
      : {}),
  },
});
