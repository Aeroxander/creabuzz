import { expect, test, type Page } from "@playwright/test";
import { getPublicKey } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import { installFakePotChain } from "../helpers/fake-pot-chain";
import { createMockRelay } from "./mock-relay";

/**
 * Start in one press, from a stranger to a live project.
 *
 * A person with no account fills in the three answers (being built, a name, one line), adds a first milestone and
 * presses Start once. The account dialog opens; when the account exists the project and its milestone are made with no
 * second press, and the page opens with `?started=1` so it
 * can welcome them. The server here is slow to load the terms, so the sign-up takes a while: the project must still be
 * made exactly once. Around that: a press that was abandoned does not start a project later, the invite-only
 * requirement is read before anything is typed, and the button says why it waits while the person's earlier projects
 * are being read.
 */

const KEY = "5".repeat(64);
const ME = getPublicKey(Uint8Array.from(Buffer.from(KEY, "hex")));

type Relay = ReturnType<typeof createMockRelay>;

async function quietChain(page: Page) {
  await page.route("http://127.0.0.1:8545/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }),
    }),
  );
}

/** The server's public information, saying who may join. */
async function answerAccess(page: Page, access: "open" | "invite_only") {
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({ name: "Mock server", access }),
    }),
  );
}

/** Terms that take their time to load, so the sign-up dialog is slow to be ready. */
async function termsAfter(page: Page, ms: number) {
  await page.route("**/api/join-policy", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.fulfill({
      status: 200,
      json: {
        policy: {
          version: "v1",
          terms_markdown: "# Terms\n\nBe kind.",
          privacy_markdown: "# Privacy",
          age_attestation_required: false,
        },
      },
    });
  });
}

async function open(
  page: Page,
  relay: Relay,
  {
    signedIn = false,
    access,
  }: { signedIn?: boolean; access?: "open" | "invite_only" } = {},
) {
  await quietChain(page);
  await relay.install(page);
  // After the mock server's own routes, so what it says about who may join is this.
  if (access) await answerAccess(page, access);
  if (signedIn) {
    await page.addInitScript((key) => {
      localStorage.setItem("buzz.identity.nsec", key);
      localStorage.setItem("buzz.identity.backedUp", "1");
    }, KEY);
  }
  await page.goto("/start");
}

/** A milestone date well ahead of today, as the date box takes it. */
const DUE = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

const projects = (relay: Relay) => relay.events.filter((e) => e.kind === 37001);
const goals = (relay: Relay) =>
  relay.events.filter((e) => e.tags.some((t) => t[0] === "goal"));

test("a stranger presses Start once, signs up, and lands on the live project, made exactly once", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay({ applyDeletions: true });
  await termsAfter(page, 1_500);
  await open(page, relay);

  const form = page.getByTestId("quick-start");
  // The form says what happens after the press, and says nothing about money or tokens.
  await expect(form.getByTestId("quick-next")).toHaveText(
    "Your words stay here",
  );
  await expect(form).not.toContainText("Free to start");

  await form.getByRole("radio", { name: /I'm building it/ }).click();
  await form.getByLabel("Project name").fill("Nebula");
  await form.getByLabel(/What is it\?/).fill("A free map of the night sky");
  await form
    .getByLabel("What", { exact: true })
    .fill("A first version ten people use");
  await form.getByLabel("By", { exact: true }).fill(DUE);
  await form.getByTestId("quick-category-software").click();
  await expect(form.getByTestId("quick-category-software")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // One press, pressed twice in a hurry: the account dialog opens and nothing is made yet.
  await form.getByTestId("quick-start-go").dblclick();
  await expect(page.getByTestId("onboarding-dialog")).toBeVisible();
  expect(projects(relay)).toHaveLength(0);
  await page.getByTestId("onboarding-name").fill("Mira Okafor");
  await page.getByTestId("onboarding-policy-agree").check();
  await page.getByTestId("onboarding-create").click();

  // No second press: the page reloads signed in, the project is made, and its page opens with the contract's flag.
  await expect(page).toHaveURL(/\/launchpad\/nebula\?.*started=1/, {
    timeout: 30_000,
  });
  expect(new URL(page.url()).searchParams.get("started")).toBe("1");
  await expect(
    page.getByTestId("project-goal").getByTestId("goal-text"),
  ).toHaveText("A first version ten people use");

  // Still one project and one goal after the sign-up has had time to announce itself more than once.
  await page.waitForTimeout(2_000);
  expect(projects(relay)).toHaveLength(1);
  expect(goals(relay)).toHaveLength(1);
  const [project] = projects(relay);
  expect(JSON.parse(project.content).pitch).toBe("A free map of the night sky");
  expect(JSON.parse(project.content).phase).toBe("building");
  // The kind is the project's topic; the sale-free record carries nothing else new.
  expect(project.tags).toContainEqual(["t", "software"]);
  // Nothing was left waiting: another visit to Start does not make a project.
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("creaton.start.quick.after-sign-up"),
    ),
  ).toBeNull();
});

test("a press abandoned at the account dialog and then changed does not start a project later", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  await termsAfter(page, 100);
  await open(page, relay);

  const form = page.getByTestId("quick-start");
  await form.getByRole("radio", { name: /I'm building it/ }).click();
  await form.getByLabel("Project name").fill("Comet");
  await form.getByLabel(/What is it\?/).fill("Ten built telescopes in a year");
  await form.getByTestId("quick-start-go").click();
  await expect(page.getByTestId("onboarding-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("onboarding-dialog")).toBeHidden();

  // They change their mind about the one line, then sign up from the header instead.
  await form
    .getByLabel(/What is it\?/)
    .fill("Twenty built telescopes in a year");
  await page.getByTestId("create-identity-cta").click();
  await page.getByTestId("onboarding-name").fill("Mira Okafor");
  await page.getByTestId("onboarding-policy-agree").check();
  await page.getByTestId("onboarding-create").click();

  // Signed in, the form is as they left it, and nothing was made behind their back.
  await expect(page.getByTestId("user-chip")).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByTestId("quick-start").getByLabel(/What is it\?/),
  ).toHaveValue("Twenty built telescopes in a year");
  await page.waitForTimeout(1_500);
  expect(projects(relay)).toHaveLength(0);
  expect(goals(relay)).toHaveLength(0);
});

test("invite-only: the requirement is at the top of Start for someone with no account, and nowhere else", async ({
  page,
}) => {
  const relay = createMockRelay();
  await open(page, relay, { access: "invite_only" });

  const notice = page.getByTestId("start-invite-only");
  await expect(notice).toContainText("Invite only");
  await expect(notice).toContainText("This server is invite-only.");
  await expect(notice).toContainText("open the invite link you were sent");
  await expect(notice).toContainText("can't read or post");
  // First in the form, before the heading and every box.
  const noticeBox = await notice.boundingBox();
  const firstBox = await page.getByTestId("quick-phase").boundingBox();
  expect(noticeBox && firstBox && noticeBox.y < firstBox.y).toBe(true);
});

test("invite-only: the sign-up dialog opened from Start keeps its own notice in view", async ({
  page,
}) => {
  const relay = createMockRelay();
  await open(page, relay, { access: "invite_only" });

  const form = page.getByTestId("quick-start");
  await form.getByRole("radio", { name: /I'm building it/ }).click();
  await form.getByLabel("Project name").fill("Nebula");
  await form.getByLabel(/What is it\?/).fill("A free map of the night sky");
  await form.getByTestId("quick-category-software").click();
  await form.getByTestId("quick-start-go").click();

  await expect(page.getByTestId("onboarding-dialog")).toBeVisible();
  // The dialog covers the Start notice, so the account's own warning is said in the dialog too.
  const notice = page.getByTestId("onboarding-invite-only");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Invite only");
  await expect(notice).toContainText("can't read or post");
});

test("an open server, or someone already signed in, sees no invite notice on Start", async ({
  page,
}) => {
  const relay = createMockRelay();
  await open(page, relay, { access: "open" });
  await expect(page.getByTestId("quick-start")).toBeVisible();
  await expect(page.getByTestId("start-invite-only")).toHaveCount(0);

  await page.evaluate((key) => {
    localStorage.setItem("buzz.identity.nsec", key);
  }, KEY);
  await page.route("**/info", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/nostr+json",
      body: JSON.stringify({ name: "Mock server", access: "invite_only" }),
    }),
  );
  await page.reload();
  await expect(page.getByTestId("quick-start")).toBeVisible();
  await expect(page.getByTestId("start-invite-only")).toHaveCount(0);
});

test("while the earlier projects are read, the button waits and says why, then starts", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  relay.holdReads((filter) => {
    const f = filter as { kinds?: number[]; authors?: string[] };
    return (f.kinds ?? []).includes(37001) && (f.authors ?? []).includes(ME);
  });
  await open(page, relay, { signedIn: true });

  const form = page.getByTestId("quick-start");
  await expect(form.getByTestId("quick-start-go")).toBeDisabled();
  await expect(form.getByTestId("quick-lists-loading")).toContainText(
    "Checking your earlier projects",
  );
  relay.releaseReads();
  await expect(form.getByTestId("quick-start-go")).toBeEnabled();
  await expect(form.getByTestId("quick-lists-loading")).toHaveCount(0);
});

test("an AI project says who answers for agent work and offers starter wording that fills editable boxes", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const relay = createMockRelay();
  await open(page, relay, { signedIn: true });

  const form = page.getByTestId("quick-start");
  await form.getByRole("radio", { name: /I'm building it/ }).click();
  // Nothing about agents until the kind is chosen.
  await expect(form.getByTestId("quick-ai")).toHaveCount(0);
  await form.getByTestId("quick-category-ai-agent-or-tool").click();
  await expect(form.getByTestId("quick-ai-accountability")).toHaveText(
    "An agent can do work for your project, but a named person answers for it. Goals and promises are signed by a person.",
  );
  await form.getByTestId("quick-ai-kind-dataset-benchmark").click();
  // A milestone idea fills the milestone box, which stays the founder's to edit.
  await form.getByTestId("quick-ai-goal-0").click();
  await expect(form.getByLabel("What", { exact: true })).toHaveValue(
    "A public collection of 1,000 checked examples that anyone can download.",
  );
  await expectAccessible(page, "Start with the AI starter wording open");
  // At phone width the chips wrap and nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 800 });
  // Read once the width has taken effect: the layout settles a moment after the viewport changes.
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  // First promises and tasks wait under a closed disclosure for after the start.
  await expect(form.getByTestId("quick-ai-later")).toHaveJSProperty(
    "open",
    false,
  );

  await form.getByLabel("Project name").fill("Open Skies Data");
  await form
    .getByLabel(/What is it\?/)
    .fill("Checked examples anyone can download");
  await form.getByLabel("By", { exact: true }).fill(DUE);
  await form.getByTestId("quick-start-go").click();
  await expect(page).toHaveURL(/\/launchpad\/open-skies-data\?.*started=1/, {
    timeout: 30_000,
  });
  const [project] = projects(relay);
  // The kind is a plain topic; the starter wording is text the founder owns, so nothing new is stored for it.
  expect(project.tags).toContainEqual(["t", "ai agent or tool"]);
  expect(JSON.stringify(project)).not.toContain("dataset-benchmark");
});

test.describe("on a build that can put money into a pot", () => {
  // Needs the builds of `scripts/web-pot-mock-e2e.sh`: the pot build (`E2E_POT_BUILD=1`) offers the step, the plain
  // build (`E2E_POT_BUILD=0`) does not. In the default smoke build it skips.
  test.skip(
    process.env.E2E_POT_BUILD === undefined,
    "needs scripts/web-pot-mock-e2e.sh",
  );
  const POT_BUILD = process.env.E2E_POT_BUILD === "1";

  test("Start lands on the project, and Let people back this takes the keyboard to the Open to backers card", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const relay = createMockRelay();
    // A wallet the person has not connected to this page yet: the card asks for it, and nothing is read or sent.
    const chain = await installFakePotChain(page, {
      wallet: { account: `0x${"7a".repeat(20)}`, connected: false },
    });
    await relay.install(page);
    await page.addInitScript((key) => {
      localStorage.setItem("buzz.identity.nsec", key);
      localStorage.setItem("buzz.identity.backedUp", "1");
    }, KEY);
    await page.goto("/start");

    // Start asks nothing about money.
    const form = page.getByTestId("quick-start");
    await form.getByRole("radio", { name: /I'm building it/ }).click();
    await form.getByLabel("Project name").fill("Lantern");
    await form.getByLabel(/What is it\?/).fill("Street lights that run on sun");
    await form
      .getByLabel("What", { exact: true })
      .fill("Ten lights on one street");
    await form.getByLabel("By", { exact: true }).fill(DUE);
    await expect(form).not.toContainText(/backers|wallet|network/i);
    await form.getByTestId("quick-start-go").click();
    await expect(page).toHaveURL(/\/launchpad\/lantern\?.*started=1/, {
      timeout: 30_000,
    });

    // The project was made with no network named: the old kit's `chain` tag is not written.
    const [project] = projects(relay);
    expect(project.tags.some((tag) => tag[0] === "chain")).toBe(false);
    expect(project.tags.some((tag) => tag[0] === "chain-key")).toBe(false);

    const line = page.getByTestId("started-card");
    await expect(line).toBeVisible({ timeout: 20_000 });
    const step = line.getByRole("button", { name: "Let people back this" });
    if (!POT_BUILD) {
      // No pot network named: no step, and no card for it to lead to.
      await expect(page.getByTestId("project-goal")).toBeVisible();
      await expect(step).toHaveCount(0);
      await expect(page.getByTestId("open-to-backers")).toHaveCount(0);
      return;
    }
    const card = page.getByTestId("open-to-backers");
    await expect(step).toBeVisible({ timeout: 20_000 });
    await expect(card).toBeVisible();
    await expectAccessible(page, "a just-started project with its next step");

    // By keyboard alone: Enter on the step puts the keyboard on the card's heading, in view. It opens no dialog.
    await step.focus();
    await page.keyboard.press("Enter");
    const heading = card.getByRole("heading", {
      name: "Open Lantern to backers",
    });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // The card's own press is the next stop: here, connecting the wallet.
    await page.keyboard.press("Tab");
    await expect(
      card.getByRole("button", { name: /Connect your wallet/ }),
    ).toBeFocused();

    // Space does the same, and so does a pointer.
    await step.focus();
    await page.keyboard.press("Space");
    await expect(heading).toBeFocused();
    await step.click();
    await expect(heading).toBeFocused();
    expect(chain.sent).toHaveLength(0);
  });
});

test.describe("Let people back this when the card is slow to load", () => {
  test.skip(
    process.env.E2E_POT_BUILD !== "1",
    "needs the pot build of scripts/web-pot-mock-e2e.sh",
  );
  test.setTimeout(90_000);

  /** Start a project with the card's code held back until `release` is called; returns the started line. */
  async function startWithCardHeld(page: Page) {
    let release = () => {};
    const released = new Promise<void>((done) => {
      release = done;
    });
    await page.route("**/OpenToBackersCard-*.js", async (route) => {
      await released;
      await route.continue();
    });
    const relay = createMockRelay();
    await installFakePotChain(page, {
      wallet: { account: `0x${"7a".repeat(20)}`, connected: false },
    });
    await relay.install(page);
    await page.addInitScript((key) => {
      localStorage.setItem("buzz.identity.nsec", key);
      localStorage.setItem("buzz.identity.backedUp", "1");
    }, KEY);
    await page.goto("/start");
    const form = page.getByTestId("quick-start");
    await form.getByRole("radio", { name: /I'm building it/ }).click();
    await form.getByLabel("Project name").fill("Lantern");
    await form.getByLabel(/What is it\?/).fill("Street lights that run on sun");
    await form
      .getByLabel("What", { exact: true })
      .fill("Ten lights on one street");
    await form.getByLabel("By", { exact: true }).fill(DUE);
    await form.getByTestId("quick-start-go").click();
    await expect(page).toHaveURL(/\/launchpad\/lantern\?.*started=1/, {
      timeout: 30_000,
    });
    const line = page.getByTestId("started-card");
    await line
      .getByRole("button", { name: "Let people back this" })
      .click({ timeout: 20_000 });
    const status = line.getByTestId("started-copy-status");
    await expect(status).toHaveText(
      "The part of the page to open it to backers has not loaded yet. Press Let people back this again in a moment.",
      { timeout: 30_000 },
    );
    return { line, status, release };
  }

  test("Copy after the wait gave up says what the copy did, not the older sentence", async ({
    page,
  }) => {
    const { line, status, release } = await startWithCardHeld(page);
    await line.getByRole("button", { name: "Copy link" }).click();
    await expect(status).toHaveText(
      /^(Copied\.|Couldn't copy it for you\. Select the link above and copy it\.)$/,
    );
    release();
  });

  test("the card that comes after the wait gave up takes the sentence back, and leaves the keyboard where it is", async ({
    page,
  }) => {
    const { line, status, release } = await startWithCardHeld(page);
    const copy = line.getByRole("button", { name: "Copy link" });
    await copy.focus();
    release();
    await expect(page.getByTestId("open-to-backers")).toBeVisible({
      timeout: 20_000,
    });
    await expect(status).toHaveText("", { timeout: 5_000 });
    await expect(copy).toBeFocused();
  });
});

test.describe("Start on a build that opens new projects with a pot", () => {
  // Needs the builds of `scripts/web-pot-mock-e2e.sh`: the pot build (`E2E_POT_BUILD=1`) offers nothing of the old kit
  // on Start, the plain build (`E2E_POT_BUILD=0`) offers what it always did. In the default smoke build it skips (Start's
  // own spec, `project-goal-record.spec.ts`, checks that build).
  test.skip(
    process.env.E2E_POT_BUILD === undefined,
    "needs scripts/web-pot-mock-e2e.sh",
  );
  const POT_BUILD = process.env.E2E_POT_BUILD === "1";

  test("Start lists no old-kit way to start, and the old contributor page's address leads to Start", async ({
    page,
  }) => {
    const relay = createMockRelay();
    await open(page, relay, { signedIn: true });
    await page.goto("/start");
    const form = page.getByTestId("quick-start");
    await expect(form).toBeVisible({ timeout: 20_000 });
    // The other ways are listed on both builds: the place to work and the idea.
    await expect(page.getByTestId("start-step-idea")).toBeVisible();
    const contributor = page.getByTestId("start-go-contributor");
    if (!POT_BUILD) {
      // No pot network named: Start is as it always was, the old sale's steps and the contributor project included.
      await expect(contributor).toBeVisible();
      await expect(page.getByTestId("start-step-raise")).toBeVisible();
      await expect(page.getByTestId("start-step-run")).toBeVisible();
      await page.goto("/start/contributor");
      await expect(page).toHaveURL(/\/start\/contributor$/);
      await expect(page.getByTestId("contributor-form")).toBeVisible({
        timeout: 20_000,
      });
      return;
    }
    await expect(contributor).toHaveCount(0);
    await expect(page.getByTestId("start-contributor")).toHaveCount(0);
    await expect(page.getByTestId("start-step-raise")).toHaveCount(0);
    await expect(page.getByTestId("start-step-run")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Build with contributors|Raise money/ }),
    ).toHaveCount(0);
    await expectAccessible(page, "Start on a pot build");

    // By keyboard alone, the rows after the form are the place to work and the idea, and nothing else.
    const rows = page.getByTestId("start-steps").getByRole("link");
    await expect(rows).toHaveCount(2);
    await rows.first().focus();
    await expect(page.getByTestId("start-go-workspace")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("start-go-idea")).toBeFocused();

    // An old link, or the address typed by hand, lands on Start, with the step in its address dropped.
    await page.goto("/start/contributor?step=shares");
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByTestId("quick-start")).toBeVisible();
    await expect(page.getByTestId("contributor-form")).toHaveCount(0);
  });
});
