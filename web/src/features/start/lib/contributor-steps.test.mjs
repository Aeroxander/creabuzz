import assert from "node:assert/strict";
import test from "node:test";

import {
  CONTRIBUTOR_DEFAULTS,
  contributorIssue,
  withoutReviewer,
} from "./contributor-project.ts";
import {
  FIELD_STEP,
  STEP_KEYS,
  STEP_LABELS,
  allIssues,
  decidersLabel,
  firstIssue,
  nextStep,
  parseStep,
  prevStep,
  stepIndex,
  stepIssue,
  stepSearch,
} from "./contributor-steps.ts";

const R1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const R2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const R3 = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
const FOUNDER = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

const good = (overrides = {}) => ({
  name: "Docs Commons",
  pitch: "Open docs for everyone, written by the people who use them.",
  symbol: "DOCS",
  ...CONTRIBUTOR_DEFAULTS,
  reviewers: `${R1}\n${R2}\n${R3}`,
  quorum: "",
  reviewerTies: "Ann and Bo worked with me at Acme; I have not met Cy.",
  projects: [
    { name: "docs", check: "docs merged and reviewed", shares: "25000" },
  ],
  ...overrides,
});
const ctx = (overrides = {}, extra = {}) => ({
  draft: good(overrides),
  founderAddresses: [FOUNDER],
  weekly: null,
  ...extra,
});
const blank = () =>
  good({
    name: "",
    pitch: "",
    symbol: "",
    reviewers: "",
    reviewerTies: "",
    projects: [{ name: "", check: "", shares: "25000" }],
  });

test("the five steps are in the order of the form, and the address names them", () => {
  assert.deepEqual(
    [...STEP_KEYS],
    ["about", "work", "reviewers", "shares", "review"],
  );
  assert.deepEqual(
    STEP_KEYS.map((key) => STEP_LABELS[key]),
    ["What", "Work", "Reviewers", "Shares", "Review"],
  );
  for (const key of STEP_KEYS) assert.equal(parseStep(key), key);
  // A missing or unknown step is the first, never an error page.
  for (const odd of [undefined, null, "", "Work", "six", 3, {}])
    assert.equal(parseStep(odd), "about", String(odd));
  // The first step is the clean address; the others name themselves.
  assert.equal(stepSearch("about"), undefined);
  assert.equal(stepSearch("shares"), "shares");
  assert.equal(nextStep("about"), "work");
  assert.equal(nextStep("review"), "review");
  assert.equal(prevStep("work"), "about");
  assert.equal(prevStep("about"), "about");
  assert.equal(stepIndex("review"), 4);
});

test("every answer of the form belongs to a step, and none to the review", () => {
  const everything = good({
    builtOn: "a:b",
    remixInvited: true,
    remixAsks: "Credit us.",
    saleLot: "100",
    saleCliffDays: "0",
    saleDays: "180",
  });
  for (const field of Object.keys(everything)) {
    assert.ok(field in FIELD_STEP, `${field} has a step`);
    assert.ok(STEP_KEYS.includes(FIELD_STEP[field]), field);
    assert.notEqual(FIELD_STEP[field], "review", field);
  }
  assert.equal(FIELD_STEP.projects, "work");
  assert.equal(FIELD_STEP.quorum, "reviewers");
  assert.equal(FIELD_STEP.symbol, "shares");
});

test("a step is checked on its own answers: it never passes because a later one is wrong, or fails because of one", () => {
  // Nothing typed anywhere: each step names its own first problem.
  const empty = ctx();
  empty.draft = blank();
  assert.equal(stepIssue("about", empty)?.field, "name");
  assert.equal(stepIssue("work", empty)?.field, "projects");
  assert.equal(stepIssue("reviewers", empty)?.field, "reviewers");
  assert.equal(stepIssue("shares", empty)?.field, "symbol");
  assert.equal(stepIssue("review", empty), null);
  // The work areas are right, so the work step passes even though the reviewers box is empty (the form as a whole
  // stops at the reviewers first and never looks at the areas).
  const areasOnly = ctx({ reviewers: "", reviewerTies: "" });
  assert.equal(
    contributorIssue(areasOnly.draft, [FOUNDER])?.field,
    "reviewers",
  );
  assert.equal(stepIssue("work", areasOnly), null);
  assert.equal(stepIssue("about", areasOnly), null);
  assert.equal(stepIssue("shares", areasOnly), null);
  // And the first step passes with everything after it blank.
  const first = ctx({ name: "Docs", pitch: "A place for the docs to live." });
  first.draft = {
    ...blank(),
    name: "Docs",
    pitch: "A place for the docs to live.",
  };
  assert.equal(stepIssue("about", first), null);
  assert.notEqual(stepIssue("work", first), null);
});

test("each answer, wrong, blocks the Next of its own step with its own words", () => {
  const cases = [
    [{ name: "" }, "about", "name"],
    [{ pitch: "short" }, "about", "pitch"],
    [
      { projects: [{ name: "", check: "docs merged", shares: "25000" }] },
      "work",
      "projects",
    ],
    [
      { projects: [{ name: "docs", check: "ok", shares: "25000" }] },
      "work",
      "projects",
    ],
    [
      {
        projects: [
          { name: "docs", check: "docs merged", shares: "25000" },
          { name: "docs", check: "docs merged", shares: "25000" },
        ],
      },
      "work",
      "projects",
    ],
    [
      { projects: [{ name: "docs", check: "docs merged", shares: "lots" }] },
      "work",
      "projects",
    ],
    [{ reviewers: "" }, "reviewers", "reviewers"],
    [{ reviewers: `${R1}\n${R1}` }, "reviewers", "reviewers"],
    [{ reviewers: FOUNDER }, "reviewers", "reviewers"],
    [{ reviewers: "bob" }, "reviewers", "reviewers"],
    [{ quorum: "9" }, "reviewers", "quorum"],
    [{ reviewerTies: "" }, "reviewers", "reviewerTies"],
    [{ symbol: "x" }, "shares", "symbol"],
    [{ founderShares: "0" }, "shares", "founderShares"],
    [{ founderShares: "200000" }, "shares", "founderShares"],
    [{ budgetShares: "nothing" }, "shares", "budgetShares"],
    [{ projectCap: "999999999" }, "shares", "projectCap"],
  ];
  for (const [overrides, step, field] of cases) {
    const issue = stepIssue(step, ctx(overrides));
    assert.equal(issue?.field, field, JSON.stringify(overrides));
    assert.equal(issue?.step, step, JSON.stringify(overrides));
    assert.ok(issue.message.length > 5);
  }
  for (const key of STEP_KEYS) assert.equal(stepIssue(key, ctx()), null, key);
});

test("the work areas against the budget are the Shares step's to say, naming the step that can change them", () => {
  // Three areas of 25,000 against a budget of 50,000: each area is fine on its own, together they are not.
  const crowded = ctx({
    budgetShares: "50000",
    founderShares: "10000",
    projects: [
      { name: "docs", check: "docs merged", shares: "25000" },
      { name: "code", check: "code merged", shares: "25000" },
      { name: "art", check: "art merged", shares: "25000" },
    ],
  });
  assert.equal(
    stepIssue("work", crowded),
    null,
    "the areas are right on their own",
  );
  const fit = stepIssue("shares", crowded);
  assert.equal(fit?.field, "projects");
  assert.equal(fit?.step, "shares");
  assert.equal(fit?.also, "work");
  assert.match(fit.message, /Together the work areas award 75,000 Shares/);
  // An area bigger than the most for one area is the same kind of problem.
  const big = ctx({
    projectCap: "10000",
    projects: [{ name: "docs", check: "docs merged", shares: "25000" }],
  });
  assert.equal(stepIssue("work", big), null);
  assert.equal(stepIssue("shares", big)?.also, "work");
  // But an area with its own problem is the work step's, and the Shares step does not repeat it.
  const named = ctx({
    projects: [{ name: "", check: "docs merged", shares: "25000" }],
  });
  assert.equal(stepIssue("work", named)?.step, "work");
  assert.equal(stepIssue("shares", named), null);
});

test("the pool kit's limits and the weekly sale are checked on the step of the answer they limit", () => {
  const pool = { pool: true };
  const many = Array.from(
    { length: 9 },
    (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`,
  ).join("\n");
  assert.equal(
    stepIssue("reviewers", ctx({ reviewers: many }, { weekly: pool }))?.field,
    "reviewers",
  );
  // Without the pool kit nine reviewers are fine.
  assert.equal(stepIssue("reviewers", ctx({ reviewers: many })), null);
  assert.equal(
    stepIssue("about", ctx({ name: "N".repeat(65) }, { weekly: pool }))?.field,
    "name",
  );
  // Eight letters are fine for the form and within the pool kit's twelve.
  assert.equal(
    stepIssue("shares", ctx({ symbol: "ABCDEFGH" }, { weekly: pool })),
    null,
  );
  // The sale's own answers belong to the Shares step, and only a weekly kit reads them.
  const sale = ctx({ saleLot: "0" }, { weekly: {} });
  assert.equal(stepIssue("shares", sale)?.field, "saleLot");
  assert.equal(stepIssue("shares", ctx({ saleLot: "0" })), null);
});

test("the review lists a step's first problem each, and the steps and the whole form agree on whether there is one", () => {
  assert.deepEqual(allIssues(ctx()), []);
  assert.equal(firstIssue(ctx()), null);
  const listed = allIssues({ ...ctx(), draft: blank() });
  assert.deepEqual(
    listed.map((issue) => issue.step),
    ["about", "work", "reviewers", "shares"],
  );
  // Every kind of wrong draft: the steps find a problem exactly when the whole form does.
  const drafts = [
    {},
    { name: "" },
    { reviewers: "" },
    { reviewers: FOUNDER },
    { quorum: "5" },
    { reviewerTies: "no" },
    { founderShares: "250000" },
    { projectCap: "400000" },
    { projects: [{ name: "a", check: "xx", shares: "1" }] },
    { projects: [{ name: "docs", check: "docs merged", shares: "300001" }] },
    {
      projectCap: "300000",
      projects: [
        { name: "a", check: "docs merged", shares: "200000" },
        { name: "b", check: "code merged", shares: "200000" },
      ],
    },
  ];
  for (const overrides of drafts) {
    for (const weekly of [null, {}, { pool: true }]) {
      const context = ctx(overrides, { weekly });
      const steps = allIssues(context);
      const whole = firstIssue(context);
      assert.equal(
        steps.length === 0,
        whole === null,
        `${JSON.stringify(overrides)} weekly ${JSON.stringify(weekly)}: steps ${steps.map((i) => i.step)} whole ${whole?.field}`,
      );
      for (const issue of steps) assert.ok(STEP_KEYS.includes(issue.step));
    }
  }
});

test("how the reviewers decide is said in a few words for the review", () => {
  const label = (reviewers, quorum = "") =>
    decidersLabel({ reviewers, quorum });
  assert.equal(label(""), null);
  assert.equal(label(R1), "Decides alone");
  assert.equal(label(`${R1}\n${R2}\n${R3}`), "2 of 3 decide");
  assert.equal(label(`${R1}\n${R2}\n${R3}`, "3"), "All 3 must agree");
  assert.equal(label(`${R1}\n${R2}`), "Both must agree");
  assert.equal(label(`${R1}\n${R2}\n${R3}`, "1"), "1 of 3 decide");
  // A number that cannot be is not said.
  assert.equal(label(`${R1}\n${R2}`, "7"), null);
  assert.equal(label(`${R1}\n${R2}`, "x"), null);
});

test("removing a reviewer rewrites the box and keeps anything else typed there", () => {
  assert.equal(withoutReviewer(`${R1}\n${R2}`, R1), R2);
  assert.equal(
    withoutReviewer(`${R1}, ${R2};${R3}`, R2.toUpperCase().replace("0X", "0x")),
    `${R1}\n${R3}`,
  );
  assert.equal(withoutReviewer(R1, R1), "");
  // Not one of them: nothing is lost, and what was typed by hand is kept.
  assert.equal(withoutReviewer(`${R1}\nbob`, R2), `${R1}\nbob`);
});
