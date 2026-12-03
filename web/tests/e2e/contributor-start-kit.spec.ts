import { expect, test, type Page } from "@playwright/test";

import {
  GOOD_ANSWERS,
  expectStep,
  fillAndReachReview,
  openContributorForm,
} from "./helpers/contributor-start";
import { createMockRelay } from "./mock-relay";

/**
 * The last step of starting a contributor project on a network that CAN start one, which is what a person signed out or
 * without a wallet meets on a real server. The default build names no contributor kit, so there the last step can only show
 * a server that cannot start projects; this spec runs against a build that names one (`web/scripts/start-kit-e2e.sh`, which
 * makes it in a folder of its own) and a stand-in node. Anywhere else it skips itself.
 *
 * What it pins: a signed-out person is offered Sign up and Sign in (never advice about a wallet they cannot act on), is told
 * their answers stay, and keeps every answer through the account dialog; an invite-only server says so before the buttons;
 * a signed-in person with no wallet gets the strip for it; and in every case Start waits beside the reason it waits.
 */

test.skip(
  process.env.E2E_START_KIT_BUILD !== "1",
  "needs a build that names a contributor kit: run web/scripts/start-kit-e2e.sh",
);

const NSEC = "9".repeat(64);
const SEPOLIA = "0xaa36a7";

async function install(
  page: Page,
  { signedIn = false, inviteOnly = false } = {},
) {
  const relay = createMockRelay();
  await relay.install(page);
  // A node that names Sepolia, whose kit is a plain one (it has no market factory, so that call reverts).
  await page.route("http://127.0.0.1:8545/**", async (route) => {
    const body = route.request().postDataJSON() as {
      id: number;
      method: string;
      params?: { data?: string }[];
    };
    const reply = (extra: Record<string, unknown>) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id: body.id, ...extra }),
      });
    if (body.method === "eth_chainId") return reply({ result: SEPOLIA });
    if (body.method === "eth_call") {
      // `decimals()`: the currency has six; every other call, the kit's market factory among them, reverts.
      return body.params?.[0]?.data === "0x313ce567"
        ? reply({ result: `0x${"6".padStart(64, "0")}` })
        : reply({ error: { code: 3, message: "execution reverted" } });
    }
    return reply({ result: "0x" });
  });
  await page.route("**/api/join-policy", (route) =>
    route.fulfill({
      status: 200,
      json: {
        policy: {
          version: "v1",
          terms_markdown: "# Terms",
          privacy_markdown: "# Privacy",
          age_attestation_required: false,
        },
      },
    }),
  );
  if (inviteOnly)
    await page.route("**/info", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/nostr+json",
        body: JSON.stringify({ name: "Mock server", access: "invite_only" }),
      }),
    );
  if (signedIn)
    await page.addInitScript((nsec) => {
      window.localStorage.setItem("buzz.identity.nsec", nsec);
      window.localStorage.setItem("buzz.identity.backedUp", "1");
      window.localStorage.setItem(
        "creaton.joinPolicy.accepted",
        JSON.stringify({ version: "v1", at: 1 }),
      );
    }, NSEC);
  return relay;
}

test("signed out, the last step offers Sign up and Sign in, says the answers stay, and signing up keeps every answer", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await install(page);
  await openContributorForm(page);
  // Nothing on the steps blames the server: it can start projects.
  await expect(page.getByTestId("contributor-gate-banner")).toHaveCount(0);
  await fillAndReachReview(page);

  const panel = page.getByTestId("contributor-signed-out");
  await expect(panel).toContainText("Make your account to start.", {
    timeout: 20_000,
  });
  await expect(panel.getByTestId("contributor-sign-up")).toBeVisible();
  await expect(panel.getByTestId("contributor-sign-in")).toBeVisible();
  await expect(panel).toContainText("Your answers stay here.");
  // Never the advice a signed-out person cannot follow, and no second gate beside the panel.
  await expect(page.getByTestId("contributor-form")).not.toContainText(
    /wallet in this browser|reload this page/,
  );
  await expect(page.getByTestId("contributor-gate")).toHaveCount(0);
  // Start waits, and the panel's own words are its reason.
  const submit = page.getByTestId("contributor-submit");
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute(
    "aria-describedby",
    "contributor-account-note",
  );
  await expect(page.locator("#contributor-account-note")).toHaveText(
    "Make your account to start.",
  );

  await panel.getByTestId("contributor-sign-up").click();
  await page.getByTestId("onboarding-name").fill("Mira Okafor");
  await page.getByTestId("onboarding-policy-agree").check();
  await page.getByTestId("onboarding-create").click();
  await expect(page.getByTestId("user-chip")).toBeVisible({ timeout: 30_000 });
  // The same step, every answer in place, and the panel is gone for the account block.
  await expectStep(page, "review");
  await expect(page.getByTestId("contributor-summary-about")).toContainText(
    GOOD_ANSWERS.name,
  );
  await expect(page.getByTestId("contributor-summary-reviewers")).toContainText(
    "2 of 3 decide",
  );
  await expect(page.getByTestId("contributor-signed-out")).toHaveCount(0);
  await expect(page.getByTestId("contributor-account-block")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("contributor-form-restored")).toHaveCount(0);
});

test("Sign in on the last step opens the sign-in box, and an invite-only server says so before the buttons", async ({
  page,
}) => {
  await install(page, { inviteOnly: true });
  await openContributorForm(page);
  await fillAndReachReview(page);
  const panel = page.getByTestId("contributor-signed-out");
  const notice = panel.getByTestId("start-invite-only");
  await expect(notice).toContainText("Invite only", {
    timeout: 20_000,
  });
  await expect(notice).toContainText("This server is invite-only.");
  // Said first: above the buttons in the page, not after them.
  const noticeFirst = await panel.evaluate((el) => {
    const first = el.querySelector('[data-testid="start-invite-only"]');
    const button = el.querySelector('[data-testid="contributor-sign-up"]');
    return Boolean(
      first &&
        button &&
        first.compareDocumentPosition(button) &
          Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(noticeFirst).toBe(true);
  await panel.getByTestId("contributor-sign-in").click();
  await expect(page.getByTestId("onboarding-signin-key")).toBeVisible();
});

test("signed in with no wallet, the last step says how to get one, Start waits beside it, and the earlier steps are not held up", async ({
  page,
}) => {
  await install(page, { signedIn: true });
  await openContributorForm(page);
  await expect(page.getByTestId("contributor-gate-banner")).toHaveCount(0);
  await fillAndReachReview(page);
  const block = page.getByTestId("contributor-account-block");
  await expect(block).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("contributor-signed-out")).toHaveCount(0);
  const submit = page.getByTestId("contributor-submit");
  await expect(submit).toBeDisabled();
  // Start's description is on the page, and it is the block that says what to do.
  await expect(submit).toHaveAttribute(
    "aria-describedby",
    "contributor-account-note",
  );
  await expect(block).toHaveAttribute("id", "contributor-account-note");
});
