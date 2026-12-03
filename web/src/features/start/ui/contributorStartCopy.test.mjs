import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as copy from "../lib/contributor-start-copy.ts";

/**
 * Plain words ask for a word to be explained once per screen. On the contributor Start page that word is Shares: the
 * Shares step defines it as votes in the project, and nothing else on the page (the rules, the board note, the steps, the
 * weekly sale) says so again, in any wording. The words are read from the copy module the page renders from; the source
 * files are scanned too, for wording that bypasses it.
 */
const dir = (name) => fileURLToPath(new URL(name, import.meta.url));
const read = (name) => readFileSync(dir(name), "utf8");

// Any way of saying what a Share is: "which are votes", "Shares are votes", "the project's voting tokens".
const DEFINES_SHARES =
  /\b(?:which are|are|is|as|the project'?s)\s+(?:a\s+)?(?:votes?|voting tokens)\b|voting tokens/i;

/** Everything the page says besides the one definition: every step's heading and hint, the rules, the hints, the success text. */
const BESIDE_DEFINITION = [
  ...Object.values(copy.STEP_COPY).flatMap((step) => [
    step.title,
    ...(step.hint === copy.SHARES_DEFINITION ? [] : [step.hint]),
  ]),
  ...copy.beforeYouStart(true),
  ...copy.beforeYouStart(false),
  copy.BEFORE_YOU_START_TITLE,
  copy.QUORUM_HINT,
  copy.TIES_HINT,
  copy.NO_LINKED_PEOPLE,
  copy.DONE_TEXT,
  copy.SALE_INTRO,
  copy.SALE_CLIFF_HINT,
  copy.SALE_DAYS_HINT,
];

test("the matcher catches every wording of the definition", () => {
  for (const repeat of [
    "Shares, which are votes in the project",
    "Shares are votes in the project",
    "Shares, the project's voting tokens",
    "Each Share is a vote",
    "your voting tokens",
  ])
    assert.match(repeat, DEFINES_SHARES, repeat);
  // Saying that the project votes is not saying what a Share is.
  for (const fine of [
    "then the project votes on an award",
    "Selling opens after two project votes, at least 30 days apart",
    "so you can open and back the first votes",
  ])
    assert.doesNotMatch(fine, DEFINES_SHARES, fine);
});

test("Shares are defined once, as the hint under the Shares step's heading", () => {
  assert.equal(copy.SHARES_DEFINITION, "Shares are votes in the project.");
  assert.match(copy.SHARES_DEFINITION, DEFINES_SHARES);
  assert.equal(copy.STEP_COPY.shares.hint, copy.SHARES_DEFINITION);
  for (const text of BESIDE_DEFINITION)
    assert.doesNotMatch(text, DEFINES_SHARES);
});

test("no source file of the contributor Start page defines Shares a second time", () => {
  const ui = dir("./");
  const steps = dir("./contributor-start/");
  const lib = dir("../lib/");
  const files = [
    ...readdirSync(ui).map((name) => [ui, name]),
    ...readdirSync(steps).map((name) => [steps, name]),
    ...readdirSync(lib).map((name) => [lib, name]),
  ]
    .filter(([, name]) => /\.(tsx?|mjs)$/.test(name) && !/\.test\./.test(name))
    // The chooser between ways to start is its own screen, with its own sentence about Shares.
    .filter(([, name]) => name !== "StartPage.tsx")
    .map(([where, name]) => [name, readFileSync(`${where}${name}`, "utf8")]);
  // The page's components and the libraries behind it are all in the scan.
  for (const name of [
    "ContributorStartPage.tsx",
    "AboutStep.tsx",
    "WorkStep.tsx",
    "ReviewersStep.tsx",
    "SharesStep.tsx",
    "ReviewStep.tsx",
    "FirstProjectsField.tsx",
    "ReviewersPicked.tsx",
    "RemixFields.tsx",
    "WeeklySaleFields.tsx",
    "contributor-project.ts",
    "contributor-flow.ts",
    "contributor-steps.ts",
    "from-pitch.ts",
    "weekly-sale.ts",
    "contributor-start-copy.ts",
  ])
    assert.ok(
      files.some(([found]) => found === name),
      `${name} is scanned`,
    );
  const defining = files.flatMap(([name, text]) =>
    // Comments explain the rule; only strings and JSX text reach a reader.
    text
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .filter((line) => DEFINES_SHARES.test(line))
      .map((line) => `${name}: ${line.trim()}`),
  );
  assert.equal(defining.length, 1, defining.join("\n"));
  assert.match(defining[0], /^contributor-start-copy\.ts: .*Shares are votes/);
});

test("the rules before Start still state what a founder must know before signing", () => {
  const rules = copy.beforeYouStart(true).join("\n");
  assert.equal(copy.beforeYouStart(true).length, 4);
  assert.match(rules, /No token sale/);
  assert.match(rules, /Shares can't be sold at first/);
  assert.match(rules, /Approval alone gives no Shares\./);
  assert.match(rules, /two project votes, at least 30 days apart/);
  assert.match(rules, /can still receive money/);
  assert.match(rules, /reviewers you name check the work/);
  assert.match(rules, /the project votes on an award/);
  // Each is one short line.
  for (const rule of copy.beforeYouStart(true))
    assert.ok(rule.split(/\s+/).length <= 30, rule);
});

test("a contributor-only build keeps every rule and never brings a sale up", () => {
  const raises = copy.beforeYouStart(true);
  const pilot = copy.beforeYouStart(false);
  assert.equal(pilot.length, raises.length);
  assert.deepEqual(pilot.slice(1), raises.slice(1));
  assert.equal(pilot[0], "You start with Shares of your own.");
  assert.doesNotMatch(pilot.join("\n"), /token sale|raise/i);
  // The Shares-are-sold rule is about selling later, which every build says.
  assert.match(pilot.join("\n"), /Shares can't be sold at first/);
});

test("each step has a heading and one short hint", () => {
  assert.deepEqual(Object.keys(copy.STEP_COPY), [
    "about",
    "work",
    "reviewers",
    "shares",
    "review",
  ]);
  for (const { title, hint } of Object.values(copy.STEP_COPY)) {
    assert.ok(title.length > 0 && title.split(/\s+/).length <= 6, title);
    assert.ok(hint.split(/\s+/).length <= 12, hint);
    assert.doesNotMatch(hint, /[.!?]\s+\S/, "one sentence");
  }
  assert.equal(
    copy.STEP_COPY.reviewers.hint,
    "Pick people who will check the work, not do it.",
  );
  assert.equal(
    copy.STEP_COPY.work.hint,
    "Name it and say what done looks like.",
  );
});

test("each hint reads alone and keeps the rule it carries", () => {
  // One reviewer is enough (D218): no hint asks for two to agree or for three people.
  assert.match(copy.QUORUM_HINT, /more than half/i);
  assert.doesNotMatch(copy.QUORUM_HINT, /two|three|least/i);
  assert.doesNotMatch(copy.STEP_COPY.reviewers.hint, /three|two/i);
  // The ties must still be asked for, and "none" allowed.
  assert.match(copy.TIES_HINT, /"none"/);
  // Where the answer shows is said visibly beside the field, not only in a placeholder that vanishes on typing.
  assert.equal(copy.TIES_SHOWN, "Shown on the project page");
  // The steps are gone once the project exists: the success text keeps the founder's step and the next action.
  assert.match(copy.DONE_TEXT, /You accept each submission/);
  assert.match(copy.DONE_TEXT, /your reviewers check it/);
  // A hint that points at "the wait above" cannot be read alone.
  assert.doesNotMatch(copy.SALE_DAYS_HINT, /\babove\b|\bbelow\b/);
  assert.match(copy.SALE_DAYS_HINT, /wait ends/);
});

test("selling is one word, and unlocking is said once on the page, in the field it names", () => {
  const page = [...copy.beforeYouStart(true), copy.SALE_INTRO].join("\n");
  assert.doesNotMatch(page, /transfer|market/i);
  assert.match(copy.SALE_INTRO, /once selling opens/);
  assert.match(copy.beforeYouStart(true)[2], /Selling opens/);
  for (const text of BESIDE_DEFINITION) assert.doesNotMatch(text, /unlock/i);
  // The free test token is said in the sale intro alone.
  const mentions = BESIDE_DEFINITION.filter((text) =>
    /free test token/.test(text),
  );
  assert.deepEqual(mentions, [copy.SALE_INTRO]);
});

test("the steps render from the copy module, not from lines of their own", () => {
  assert.match(read("./contributor-start/StepFrame.tsx"), /STEP_COPY\[step\]/);
  assert.match(
    read("./contributor-start/ReviewStep.tsx"),
    /beforeYouStartChips\(raisesOffered\(\)\)\.map/,
  );
  // The award rule's whole sentence is one info button away, not gone.
  assert.match(
    read("./contributor-start/ReviewStep.tsx"),
    /beforeYouStart\(raisesOffered\(\)\)\[1\]/,
  );
  assert.match(
    read("./contributor-start/ReviewStep.tsx"),
    /BEFORE_YOU_START_TITLE/,
  );
  assert.match(read("./contributor-start/RunCard.tsx"), /\{DONE_TEXT\}/);
  const reviewers = read("./contributor-start/ReviewersStep.tsx");
  assert.match(reviewers, /hint=\{QUORUM_HINT\}/);
  assert.match(reviewers, /hint=\{TIES_HINT\}/);
  assert.match(reviewers, /\{TIES_SHOWN\}/);
  const sale = read("./WeeklySaleFields.tsx");
  assert.match(sale, /\{SALE_INTRO\}/);
  assert.match(sale, /hint=\{SALE_CLIFF_HINT\}/);
  assert.match(sale, /hint=\{SALE_DAYS_HINT\}/);
  // No explaining card above the form: the header says no more than the title.
  const page = read("./ContributorStartPage.tsx");
  assert.doesNotMatch(
    page,
    /startHeaderDescription|WHAT_IT_IS_POINTS|whatItIsTitle/,
  );
  assert.match(page, /<PageHeader title="Start a contributor project" \/>/);
});

test("nobody to pick and no network each say what to do, and that Shares are not needed to begin (D218, 2.6)", () => {
  assert.match(copy.NO_LINKED_PEOPLE, /Ask people to link an account/);
  assert.match(copy.NO_LINKED_PEOPLE, /paste addresses/);
  assert.match(copy.NO_NETWORK_LINE, /this server could not reach its network/);
  assert.match(copy.NO_NETWORK_LINE, /don't need Shares to start a project/);
  for (const line of [copy.NO_LINKED_PEOPLE, copy.NO_NETWORK_LINE]) {
    assert.doesNotMatch(line, /wallet|nsec|relay|network setting/i);
    for (const sentence of line.split(/(?<=[.:?])\s+/))
      assert.ok(sentence.split(/\s+/).length <= 30, sentence);
  }
  // The page renders them, and the way out names where it goes.
  const picked = read("./ReviewersPicked.tsx");
  assert.match(picked, /\{NO_LINKED_PEOPLE\}/);
  assert.match(picked, /\{leave\}/);
  const page = read("./ContributorStartPage.tsx");
  assert.match(page, /project=\{fromIdea\}/);
  const leave = read("./LeaveSharesSetup.tsx");
  assert.match(leave, /Back to my project/);
  assert.match(leave, /Back to Start/);
  // A stop the server cannot get past is said on the steps, with the way out beside it, never only on the last one.
  const banner = read("./contributor-start/GateBanner.tsx");
  assert.match(banner, /LeaveSharesSetup/);
  assert.match(banner, /no-network/);
  assert.match(page, /<GateBanner/);
});
