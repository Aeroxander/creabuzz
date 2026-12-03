import { expect, test, type Page } from "@playwright/test";
import { getPublicKey } from "nostr-tools/pure";

import { expectAccessible } from "../helpers/a11y";
import {
  GOOD_ANSWERS,
  fillAbout,
  fillReviewers,
  fillWork,
  pressNext,
} from "./helpers/contributor-start";
import { COMMUNITY_HOST, createMockRelay } from "./mock-relay";

/**
 * The pilot build in the browser: the app built the way the hosted image builds it (`VITE_CONTRIBUTOR_ONLY=1`), against
 * a stubbed server. Run by `scripts/web-pilot-e2e.sh`, which makes that build in a folder of its own and serves it on
 * :4186 (E2E_DIST / E2E_PORT), so it never touches the shared suite's build on :4173. The default build's specs prove the
 * raise screens work; this one proves a pilot member never meets them, and meets what replaced them: Discover's one list
 * of projects, Start's contributor project, "Your projects", the community Tasks board as plain to-dos, and setup with no AI
 * helpers. The rules themselves are unit-tested with the same settings (`src/app/lib/pilot-gates.test.mjs`).
 */

test.skip(
  process.env.E2E_PILOT_BUILD !== "1",
  "needs the contributor-only build: run scripts/web-pilot-e2e.sh",
);

const NSEC = "57".repeat(32);
const ME = getPublicKey(
  Uint8Array.from(NSEC.match(/.{2}/g) ?? [], (b) => Number.parseInt(b, 16)),
);
const FOUNDER = "ab".repeat(32);
const ADMIN = "b".repeat(64);
const NOW = Math.floor(Date.now() / 1000);
const PHONE = { width: 390, height: 844 };
const CHANNEL_ID = "0f0f0f0f-1111-2222-3333-444444444444";

type Relay = ReturnType<typeof createMockRelay>;

function launch(
  d: string,
  name: string,
  content: Record<string, unknown>,
  extraTags: string[][] = [],
  createdAt = NOW - 3_600,
) {
  return {
    id: `launch-${d}`,
    pubkey: FOUNDER,
    created_at: createdAt,
    kind: 37001,
    tags: [
      ["d", d],
      ["name", name],
      ["t", "dao-launchpad"],
      ["chain", "31337"],
      ...extraTags,
    ],
    content: JSON.stringify(content),
    sig: "sig",
  };
}

const contributorProject = launch(
  "docs-commons",
  "Docs Commons",
  {
    pitch: "Open docs for everyone, written by the people who use them.",
    stage: "graduated",
    funding: {
      stance: "not-raising",
      seeking: ["contributors"],
      path: "contributors",
    },
    tokenPlan: {
      mode: "dao",
      name: "Docs Commons",
      symbol: "DOCS",
      supply: "100000",
    },
  },
  [
    ["admission", "community"],
    ["token", `0x${"5e".repeat(20)}`],
    ["treasury", `0x${"da".repeat(20)}`],
  ],
);

const idea = launch(
  "night-sky",
  "Night Sky Atlas",
  {
    pitch: "A map of the night sky anyone can add to.",
    stage: "draft",
  },
  [],
  NOW - 3_000,
);

/** A raise another build published to the same server: the pilot never lists it, and never offers to back it. */
const raise = launch(
  "quasar",
  "Quasar Telescope",
  {
    pitch: "A telescope you can rent by the night.",
    stage: "live",
    currency: "USDC",
    budget: "2000000",
    requiredRaised: "12000000",
    floorPrice: "1000",
    tokenPlan: { mode: "dao", name: "Quasar", symbol: "QSR", supply: "1000" },
  },
  [["auction", `0x${"ac".repeat(20)}`]],
  NOW - 2_000,
);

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

/** The signed-in person owns the community, so whatever is missing is missing because of the build, not their role. */
const owner = {
  id: "members-owner",
  pubkey: ADMIN,
  created_at: 100,
  kind: 13534,
  tags: [["-"], ["member", ME, "owner"]],
  content: "",
  sig: "sig",
};

/** A task on the community board that an older build gave a points reward. */
const task = {
  id: `${"1".repeat(8)}${"e".repeat(56)}`,
  pubkey: ME,
  created_at: 1_700_000_200,
  kind: 44011,
  tags: [
    ["d", "task-docs"],
    ["p", ME],
  ],
  content: JSON.stringify({
    title: "Write the setup guide",
    description: "Plain words, one page",
    status: "done",
    milestone: "Public beta",
    reward: 40,
  }),
  sig: "0".repeat(128),
};

async function signIn(page: Page) {
  await page.addInitScript((nsec) => {
    window.localStorage.setItem("buzz.identity.nsec", nsec);
    window.localStorage.setItem("buzz.identity.backedUp", "1");
  }, NSEC);
}

/**
 * A chain that answers every read with nothing: no logs, empty words. The pages here only need to render; what the
 * chain says about a project is the contributor journeys' business.
 */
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

async function openCommunity(page: Page, relay: Relay) {
  relay.seed(general);
  relay.seed(owner);
  await relay.install(page);
  await signIn(page);
  await page.goto(`/c/${COMMUNITY_HOST}`);
  await page.getByTestId("content-pane").waitFor();
  if (await page.getByTestId("open-channel-list").isVisible()) {
    await page.getByTestId("open-channel-list").click();
  }
  // The owner's own entries are there, so the absent ones are absent for the build.
  await expect(page.getByTestId("work-toggle")).toBeVisible({
    timeout: 20_000,
  });
}

test("a community has no AI helpers or Org page, says Notices, and its setup counts no helpers", async ({
  page,
}) => {
  const relay = createMockRelay();
  await openCommunity(page, relay);
  await expect(page.getByTestId("start-project-toggle")).toBeVisible();
  await expect(page.getByTestId("fleet-toggle")).toHaveCount(0);
  await expect(page.getByTestId("org-toggle")).toHaveCount(0);
  await expect(page.getByTestId("dms-toggle")).toHaveText("Notices");

  await page.getByTestId("start-project-toggle").click();
  const picker = page.getByTestId("start-project");
  await expect(picker).toBeVisible();
  await expect(picker).toContainText("4 rooms · 2 boards · 3 shared pages");
  await expect(picker).not.toContainText(/AI helper/i);
  await page.getByTestId("template-preview-toggle").click();
  await expect(page.getByTestId("template-preview")).not.toContainText(
    /AI helper|helper limit/i,
  );
});

test("the community Tasks board is plain to-dos: no points, no claim, no addresses or network names", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(task);
  await openCommunity(page, relay);
  await page.getByTestId("work-toggle").click();
  await page.getByTestId("work-view-list").click();
  await page.getByText("Write the setup guide").first().click();
  const content = page.getByTestId("content-pane");
  await expect(content).toContainText("Write the setup guide");
  await expect(content.getByTestId("task-reward")).toHaveCount(0);
  await expect(content.getByTestId("task-claim")).toHaveCount(0);
  await expect(content).not.toContainText(/points/i);
  await expect(content).not.toContainText("0x");
  await expect(content).not.toContainText("network (");
});

test("the communities page offers no Repositories", async ({ page }) => {
  const relay = createMockRelay();
  await relay.install(page);
  await signIn(page);
  await page.goto("/c");
  await expect(page.getByRole("heading", { name: "Communities" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("link", { name: "Repositories" })).toHaveCount(0);
});

test("Discover lists every project as a project, with no Projects/Ideas split, never a raise or a way to back one", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(contributorProject);
  relay.seed(idea);
  relay.seed(raise);
  await quietChain(page);
  await relay.install(page);
  await signIn(page);
  await page.goto("/discover");
  const list = page.getByTestId("discover-launch-list");
  await expect(list).toContainText("Docs Commons", { timeout: 20_000 });
  // A project with no sale terms (what Start makes) is listed and counted as a project, not filed as an idea.
  await expect(list).toContainText("Night Sky Atlas");
  await expect(page.getByTestId("discover-count-line")).toHaveText(
    "2 projects",
  );
  // No sales are offered here, so there is nothing to split: no filter chips at all.
  await expect(
    page.getByRole("tablist", { name: "Filter what is shown" }),
  ).toHaveCount(0);
  for (const id of ["all", "fundraising", "ideas", "daos", "hiring"]) {
    await expect(page.getByTestId(`discover-filter-${id}`)).toHaveCount(0);
  }
  await expect(list).not.toContainText(/\bideas?\b/i);
  await expect(page.getByText("Quasar Telescope")).toHaveCount(0);
  await expect(page.getByText(/Back this launch/)).toHaveCount(0);
  await expect(page.getByTestId("discover-start-project")).toHaveAttribute(
    "href",
    "/start/contributor",
  );
});

test("the sale list and its wizard are not served: the address leads to Discover", async ({
  page,
}) => {
  const relay = createMockRelay();
  await relay.install(page);
  await signIn(page);
  for (const path of ["/launchpad", "/launchpad?start=sale"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/discover$/, { timeout: 20_000 });
    await expect(page.getByTestId("discover-count-line")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Set up a sale/ }),
    ).toHaveCount(0);
    await expect(page.getByTestId("wizard-step-token")).toHaveCount(0);
  }
});

test("Start offers building with contributors, and no raise", async ({
  page,
}) => {
  const relay = createMockRelay();
  await relay.install(page);
  await signIn(page);
  await page.goto("/start");
  const contributor = page.getByTestId("start-contributor");
  await expect(contributor).toContainText("Build with contributors", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("start-go-contributor")).toBeVisible();
  await expect(page.getByTestId("start-step-raise")).toHaveCount(0);
  // No second list of options: the form is the way to start, and the contributor project the only other one.
  await expect(page.getByTestId("start-steps")).toHaveCount(0);
  await expect(page.getByText("Other ways to start")).toHaveCount(0);
  await expect(page.getByTestId("start-other")).not.toContainText(
    /raise|sale|backer/i,
  );
});

test("Start's contributor page defines Shares once, on the Shares step, and offers no raise and no remix", async ({
  page,
}) => {
  const relay = createMockRelay();
  await relay.install(page);
  await signIn(page);
  await page.goto("/start/contributor");
  await expect(page.getByTestId("contributor-form")).toBeVisible({
    timeout: 20_000,
  });
  // Nothing about a sale or about building on another project, and no way across to a raise.
  await expect(page.getByTestId("contributor-remix-disclosure")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Other ways to start" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("contributor-form")).not.toContainText(
    /raise|sale|backer/i,
  );
  await fillAbout(page, GOOD_ANSWERS);
  await pressNext(page, "about");
  await fillWork(page, GOOD_ANSWERS.areas);
  await pressNext(page, "work");
  await fillReviewers(page, GOOD_ANSWERS);
  await pressNext(page, "reviewers");
  await expect(page.getByTestId("contributor-step-hint")).toHaveText(
    "Shares are votes in the project.",
  );
  await expect(
    page.getByText(/votes in the project|voting tokens/i),
  ).toHaveCount(1);
  // The pilot build has no weekly sale in its form either.
  await expect(page.getByTestId("contributor-weekly-disclosure")).toHaveCount(
    0,
  );
  await pressNext(page, "shares");
  // The rules before Start keep every rule and never bring a sale up, not even to say there is none.
  const rules = page.getByTestId("contributor-no-raise");
  await expect(rules).toContainText("You start with Shares");
  await expect(rules).toContainText(
    "Can't sell until 2 votes, at least 30 days apart",
  );
  await expect(rules).not.toContainText(/token sale|raise/i);
});

test("Home's navigation shows You only to someone with an account", async ({
  page,
}) => {
  const relay = createMockRelay();
  await relay.install(page);
  await page.goto("/");
  await expect(page.getByTestId("app-nav-home")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("app-nav-portfolio")).toHaveCount(0);

  await signIn(page);
  await page.goto("/");
  await expect(page.getByTestId("app-nav-portfolio")).toHaveText(/You/, {
    timeout: 20_000,
  });
});

test("with no sales, no investing and no contributor kit, You and a profile carry no money cards", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(contributorProject);
  await quietChain(page);
  await relay.install(page);
  await signIn(page);
  // You: the projects, and no "Project Shares you hold" card asking for a wallet.
  await page.goto("/portfolio");
  await expect(page.getByTestId("portfolio-page")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("portfolio-page")).toContainText(
    "how each is keeping its promises.",
  );
  await expect(page.getByText("Project Shares you hold")).toHaveCount(0);
  await expect(page.getByTestId("portfolio-page")).not.toContainText(
    /wallet|Shares you hold/i,
  );
  // A profile: the follower counts stay; no payment wallet line, and no score beside "Nobody is scored or ranked".
  await page.goto(`/u/${ME}`);
  await expect(page.getByTestId("profile-following-count")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByTestId("profile-followers-count")).toBeVisible();
  await expect(page.getByTestId("payment-wallet")).toHaveCount(0);
  await expect(page.getByTestId("profile-score")).toHaveCount(0);
  await expect(page.getByText("No wallet shared")).toHaveCount(0);
});

test("a contributor project's Funds tab shows no Trading card: trading is off in the pilot build", async ({
  page,
}) => {
  const relay = createMockRelay();
  relay.seed(contributorProject);
  await quietChain(page);
  await relay.install(page);
  await signIn(page);
  await page.goto(`/launchpad/docs-commons?author=${FOUNDER}&tab=treasury`);
  await expect(
    page.getByRole("tab", { name: "Funds", exact: true }),
  ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
  // The Funds tab itself is there; the card, and its line about a network without trading, are not.
  await expect(page.getByTestId("contributor-funds")).toBeVisible();
  await expect(page.getByTestId("trading")).toHaveCount(0);
  await expect(page.getByText(/Trading isn't set up/)).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`a contributor project's page is accessible on a phone (${scheme})`, async ({
    page,
  }) => {
    const relay = createMockRelay();
    relay.seed(contributorProject);
    await quietChain(page);
    await relay.install(page);
    await signIn(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.addInitScript((theme) => {
      window.localStorage.setItem("buzz.theme", theme);
    }, scheme);
    await page.setViewportSize(PHONE);
    await page.goto(`/launchpad/docs-commons?author=${FOUNDER}`);
    await expect(
      page.getByRole("heading", { name: "Docs Commons" }).first(),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Back this launch/)).toHaveCount(0);
    // Nothing wider than the phone: a page that scrolls sideways hides half of every line.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expectAccessible(page, `contributor project on a phone, ${scheme}`);
  });
}
