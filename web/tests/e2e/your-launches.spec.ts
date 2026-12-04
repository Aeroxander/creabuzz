import { expect, test } from "@playwright/test";

import { createMockRelay } from "./mock-relay";
import {
  coordOf,
  DAY,
  event,
  install,
  now,
  projectRecord,
  pubkeyOf,
} from "./helpers/project-world";

/**
 * A founder learns about new followers at the top of Notifications. When that can't be checked, the section says so
 * and offers a retry, instead of looking like there is nothing new.
 */

const FOUNDER_KEY = "b1".repeat(32);
const FOUNDER = pubkeyOf(FOUNDER_KEY);
const FAN = pubkeyOf("b2".repeat(32));

function seeded() {
  const relay = createMockRelay();
  relay.seed(event(0, FOUNDER, { name: "Fay Founder" }, [], now() - 30 * DAY));
  relay.seed(event(0, FAN, { name: "Sam Fan" }, [], now() - 30 * DAY));
  relay.seed(projectRecord(FOUNDER, "orbit", "Orbit", now() - 2 * DAY));
  relay.seed(
    event(10003, FAN, "", [["a", coordOf(FOUNDER, "orbit")]], now() - DAY),
  );
  return relay;
}

test("a new follower is news on Notifications", async ({ page }) => {
  const relay = seeded();
  await install(page, relay, FOUNDER_KEY);
  await page.goto("/social/notifications");
  await expect(page.getByTestId("your-launches-supporters")).toContainText(
    "1 new follower on Orbit",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("your-launches-failed")).toHaveCount(0);
});

test("when followers can't be checked, Notifications says so and a retry brings the news", async ({
  page,
}) => {
  const relay = seeded();
  relay.refuseReads((filter) =>
    filter.kinds?.includes(10003) && filter["#a"]
      ? "error: could not read follow lists"
      : null,
  );
  await install(page, relay, FOUNDER_KEY);
  await page.goto("/social/notifications");
  await expect(page.getByTestId("your-launches-failed")).toContainText(
    "Couldn't check your projects for new followers",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("your-launches-supporters")).toHaveCount(0);

  relay.refuseReads(null);
  await page.getByTestId("your-launches-retry").click();
  await expect(page.getByTestId("your-launches-supporters")).toContainText(
    "1 new follower on Orbit",
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("your-launches-failed")).toHaveCount(0);
});
