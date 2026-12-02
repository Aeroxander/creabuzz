import { expect, type Page } from "@playwright/test";

/**
 * Filling the contributor Start form, which is five steps and shows one at a time (`/start/contributor?step=work`).
 * Every spec that used to fill the whole page at once goes through here, so the steps are walked the way a person walks
 * them: Next on each, the heading asserted, the answers typed into the fields the step really shows.
 */

export type StartStep = "about" | "work" | "reviewers" | "shares" | "review";

const ORDER: readonly StartStep[] = [
  "about",
  "work",
  "reviewers",
  "shares",
  "review",
];

export interface WorkArea {
  name: string;
  check: string;
  /** Typed into the area's size box, which the form keeps behind a Change button. */
  shares?: string;
}

export interface ContributorAnswers {
  name: string;
  pitch: string;
  areas: WorkArea[];
  /** Account addresses, pasted into the reviewers box. */
  reviewers: string[];
  /** How many must agree; left alone when absent. */
  quorum?: string;
  ties: string;
  founderShares?: string;
  budgetShares?: string;
  symbol?: string;
  projectCap?: string;
}

export const GOOD_ANSWERS: ContributorAnswers = {
  name: "Docs Commons",
  pitch: "Open docs for everyone, written by the people who use them.",
  areas: [{ name: "docs", check: "The pages are published and reviewed" }],
  reviewers: [
    "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
    "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  ],
  ties: "none",
};

/** The step on screen, read from the form. */
export async function currentStep(page: Page): Promise<StartStep> {
  const step = await page
    .getByTestId("contributor-form")
    .getAttribute("data-step");
  return step as StartStep;
}

/** Waits for the form to show `step`. */
export async function expectStep(page: Page, step: StartStep) {
  await expect(page.getByTestId("contributor-form")).toHaveAttribute(
    "data-step",
    step,
    { timeout: 15_000 },
  );
}

/** Presses Next and waits for the step after `from`. */
export async function pressNext(page: Page, from: StartStep) {
  await page.getByTestId("contributor-next").click();
  await expectStep(page, ORDER[ORDER.indexOf(from) + 1]);
}

/**
 * Goes to `step` from wherever the form is: by the progress when that step was reached, else by Next through the steps in
 * between, which must then be filled in right.
 */
export async function goToStep(page: Page, step: StartStep) {
  const here = await currentStep(page);
  if (here === step) return;
  const go = page.getByTestId(`step-progress-go-${step}`);
  if (await go.count()) {
    await go.click();
    await expectStep(page, step);
    return;
  }
  if (ORDER.indexOf(step) < ORDER.indexOf(here)) {
    await page.getByTestId("contributor-back").click();
    return goToStep(page, step);
  }
  await pressNext(page, here);
  return goToStep(page, step);
}

export async function fillAbout(
  page: Page,
  answers: Pick<ContributorAnswers, "name" | "pitch">,
) {
  await page.getByTestId("contributor-name").fill(answers.name);
  await page.getByTestId("contributor-pitch").fill(answers.pitch);
}

export async function fillWork(page: Page, areas: readonly WorkArea[]) {
  for (const [index, area] of areas.entries()) {
    if (index > 0) await page.getByTestId("contributor-project-add").click();
    const suffix = index === 0 ? "" : `-${index}`;
    await page.getByTestId(`contributor-project-name${suffix}`).fill(area.name);
    await page
      .getByTestId(`contributor-project-check${suffix}`)
      .fill(area.check);
    if (area.shares !== undefined) {
      await page.getByTestId(`contributor-project-change-${index}`).click();
      await page
        .getByTestId(`contributor-project-shares-${index}`)
        .fill(area.shares);
    }
  }
}

/** Opens a disclosure of the form (a closed one is a button saying it is not expanded). */
export async function openDisclosure(page: Page, testId: string) {
  const toggle = page.getByTestId(`${testId}-toggle`);
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
}

/** Puts reviewers into the paste box, opening it when it is closed. */
export async function pasteReviewers(page: Page, reviewers: readonly string[]) {
  await openDisclosure(page, "contributor-reviewers-paste");
  await page.getByTestId("contributor-reviewers").fill(reviewers.join("\n"));
}

export async function fillReviewers(
  page: Page,
  answers: Pick<ContributorAnswers, "reviewers" | "quorum" | "ties">,
) {
  await pasteReviewers(page, answers.reviewers);
  if (answers.quorum !== undefined) {
    if (await page.getByTestId("contributor-quorum-change").count())
      await page.getByTestId("contributor-quorum-change").click();
    await page.getByTestId("contributor-quorum").fill(answers.quorum);
  }
  await page.getByTestId("contributor-reviewer-ties").fill(answers.ties);
}

export async function fillShares(
  page: Page,
  answers: Pick<
    ContributorAnswers,
    "founderShares" | "budgetShares" | "symbol" | "projectCap"
  >,
) {
  if (answers.founderShares !== undefined)
    await page
      .getByTestId("contributor-founder-shares")
      .fill(answers.founderShares);
  if (answers.budgetShares !== undefined)
    await page
      .getByTestId("contributor-budget-shares")
      .fill(answers.budgetShares);
  if (answers.symbol !== undefined)
    await page.getByTestId("contributor-symbol").fill(answers.symbol);
  if (answers.projectCap !== undefined) {
    await openDisclosure(page, "contributor-limits");
    await page.getByTestId("contributor-project-cap").fill(answers.projectCap);
  }
}

/**
 * Fills every step in order, pressing Next on each, and stops on the last one (Review) with every answer in. What is not
 * given is left as the form starts. Starts from whichever step the form is on: it is for a form not yet touched.
 */
export async function fillAndReachReview(
  page: Page,
  answers: Partial<ContributorAnswers> = {},
) {
  const all = { ...GOOD_ANSWERS, ...answers };
  await goToStep(page, "about");
  await fillAbout(page, all);
  await pressNext(page, "about");
  await fillWork(page, all.areas);
  await pressNext(page, "work");
  await fillReviewers(page, all);
  await pressNext(page, "reviewers");
  await fillShares(page, all);
  await pressNext(page, "shares");
  await expectStep(page, "review");
}

/** Opens `/start/contributor` and waits for the first step. */
export async function openContributorForm(page: Page, search = "") {
  await page.goto(`/start/contributor${search}`);
  await expect(page.getByTestId("contributor-form")).toBeVisible({
    timeout: 15_000,
  });
}
