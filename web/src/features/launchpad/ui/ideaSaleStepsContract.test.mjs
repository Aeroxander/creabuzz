import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The contributor-only hosted build (`VITE_CONTRIBUTOR_ONLY=1`, `raisesOffered`) shows no step that starts a sale. The
 * mocked browser suite runs one ordinary build, so it cannot switch that setting per test: the components' source is the
 * seam here, as in `shared/ui/queryErrorContract.test.mjs`. `raises-offered.test.mjs` pins the setting itself.
 */

const source = (name) =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

/** The text between `start` and the first `end` after it. */
function between(text, start, end) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `missing ${start}`);
  const to = text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing ${end} after ${start}`);
  return text.slice(from, to);
}

test("an idea's sale steps show only where the build offers raises", () => {
  const card = source("./IdeaProgressCard.tsx");
  assert.match(card, /const raises = startOffers\(\)\.saleStart;/);
  // Everything that prepares a sale sits in the `raises ?` branch, before its `) : null}`.
  const saleBranch = between(card, "{raises ? (", ") : null}");
  for (const testId of ["idea-prepare-sale", "idea-prepare-anyway"]) {
    assert.equal(
      card.split(`"${testId}"`).length - 1,
      1,
      `${testId} appears once`,
    );
    assert.match(saleBranch, new RegExp(`"${testId}"`), `${testId} is gated`);
  }
  assert.match(card, /\{raises && preparing \? \(\s*<CreateLaunchDialog/);
  // Setting up Shares is in every build, outside the sale's branch: the founder's one way to it from the page.
  const after = card.slice(card.indexOf(saleBranch) + saleBranch.length);
  assert.equal(card.split('"idea-start-contributor"').length - 1, 1);
  assert.match(after, /data-testid="idea-start-contributor"/);
  assert.match(after, /to="\/start\/contributor"/);
  assert.doesNotMatch(saleBranch, /idea-start-contributor/);
  // Never worded as something to earn.
  assert.doesNotMatch(after, /\bearn/i);
});

test("an idea asks for supporters, and reads who they are, only where the build offers raises", () => {
  const card = source("./IdeaProgressCard.tsx");
  // The count of supporters is the gate to a sale: a build with no raises shows neither the step nor its number.
  const branch = between(card, "{raises ? (", ") : null}");
  assert.match(branch, /Gather followers/);
  assert.match(branch, /"idea-supporters"/);
  assert.equal(card.split('"idea-supporters"').length - 1, 1);
  assert.match(card, /useSupporters\(raises \? \[coord\] : \[\]\)/);
});

test("an idea says nothing about a sale or money: it is a project in the open, and only following is offered", () => {
  const overview = source("./IdeaOverview.tsx");
  assert.doesNotMatch(
    overview,
    /opens a sale|no token and no money|raisesOffered/,
  );
  assert.match(overview, /Follow it to get its updates/);
});

test("the launchpad's sale buttons stay behind the same setting", () => {
  const page = source("./LaunchesPage.tsx");
  assert.match(page, /const raises = raisesOffered\(\);/);
  // A sale is started here only where the build starts them: raises offered and no pot network named.
  assert.match(page, /const saleStart = startOffers\(\)\.saleStart;/);
  assert.match(
    page,
    /useState\(start === "sale" && saleStart\)/,
    "?start=sale opens nothing without raises",
  );
  assert.match(page, /\{createOpen && saleStart \? \(/);
  assert.match(
    page,
    /\{saleStart \? \(\s*<Button\s+onClick=\{\(\) => setCreateOpen\(true\)\}/,
  );
});
