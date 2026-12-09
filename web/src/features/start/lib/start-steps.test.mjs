import assert from "node:assert/strict";
import { test } from "node:test";

import { SANDBOX_ID } from "../../launchpad/lib/sandbox.ts";
import { parseStart, START_STEPS, startSteps } from "./start-steps.ts";

const none = { madeProject: false, hasIdea: false, hasSale: false };

test("the steps come in the order most projects take them", () => {
  assert.deepEqual(
    START_STEPS.map((s) => s.key),
    ["workspace", "idea", "raise", "run"],
  );
});

test("a newcomer has nothing done and is pointed at the first step", () => {
  const steps = startSteps(none, true);
  assert.deepEqual(
    steps.map((s) => s.done),
    [false, false, false, false],
  );
  assert.deepEqual(
    steps.map((s) => s.next),
    [true, false, false, false],
  );
});

test("each step is ticked only for what the person did, and the next one moves on", () => {
  const afterProject = startSteps({ ...none, madeProject: true }, true);
  assert.deepEqual(
    afterProject.map((s) => s.done),
    [true, false, false, false],
  );
  assert.equal(afterProject.find((s) => s.next)?.key, "idea");

  const afterIdea = startSteps(
    { madeProject: true, hasIdea: true, hasSale: false },
    true,
  );
  assert.equal(afterIdea.find((s) => s.next)?.key, "raise");
});

test("someone who went straight to a sale has also, in effect, shared an idea", () => {
  const steps = startSteps({ ...none, hasSale: true }, true);
  assert.equal(steps.find((s) => s.key === "idea")?.done, true);
  assert.equal(steps.find((s) => s.key === "raise")?.done, true);
  // The workspace step is still theirs to do: nothing here says they set one up.
  assert.equal(steps.find((s) => s.next)?.key, "workspace");
});

test("running it together is never ticked and never the next thing to do", () => {
  const steps = startSteps(
    { madeProject: true, hasIdea: true, hasSale: true },
    true,
  );
  const run = steps.find((s) => s.key === "run");
  assert.equal(run?.done, false);
  assert.equal(run?.next, false);
  assert.equal(steps.filter((s) => s.next).length, 0);
});

test("a build that offers no raises shows only the idea, as an option and not a next step", () => {
  const steps = startSteps(none, false);
  assert.deepEqual(
    steps.map((s) => s.key),
    ["idea"],
  );
  // The contributor project above is the way to start: nothing here is marked next.
  assert.equal(steps.filter((s) => s.next).length, 0);
  // Nothing on the page points at a sale, the raise sandbox or a place to work the pilot cannot set up.
  for (const step of steps) {
    assert.notDeepEqual(step.target, { to: "/launchpad", start: "sale" });
    assert.notEqual(step.target.to, "/launchpad/$launchId");
    assert.notEqual(step.target.to, "/c");
    assert.doesNotMatch(
      `${step.title} ${step.line}`,
      /raise|sale|back|AI helpers/i,
    );
  }
});

test("without raises, a shared idea is ticked and still nothing is next", () => {
  const steps = startSteps(
    { madeProject: true, hasIdea: true, hasSale: false },
    false,
  );
  assert.deepEqual(
    steps.map((s) => s.done),
    [true],
  );
  assert.equal(steps.filter((s) => s.next).length, 0);
});

test("each row is a title and one short line, with no paragraph and no note", () => {
  for (const raises of [true, false])
    for (const step of startSteps(none, raises)) {
      assert.ok(step.line.split(/\s+/).length <= 9, step.line);
      assert.doesNotMatch(step.line, /[.!?]\s+\S/, "one sentence");
      assert.equal("body" in step, false);
      assert.equal("note" in step, false);
    }
});

test("with raises, the idea row says it shows who would back it", () => {
  const idea = startSteps(none, true).find((s) => s.key === "idea");
  assert.equal(idea?.line, "See who would back it.");
});

test("only the two known starts open a dialog", () => {
  assert.equal(parseStart("idea"), "idea");
  assert.equal(parseStart("sale"), "sale");
  assert.equal(parseStart("project"), undefined);
  assert.equal(parseStart(undefined), undefined);
  assert.equal(parseStart(1), undefined);
});

test("no step's words talk in protocol terms", () => {
  const text = START_STEPS.map((s) => `${s.title} ${s.line}`).join(" ");
  assert.doesNotMatch(text, /relay|nsec|npub|kind \d|contract|token/i);
});

test("the last step opens the sandbox launch the launchpad really has", () => {
  const run = START_STEPS.find((s) => s.key === "run");
  assert.deepEqual(run?.target, {
    to: "/launchpad/$launchId",
    launchId: SANDBOX_ID,
  });
});

test("a build with raises keeps the place to work, in its own words", () => {
  const workspace = startSteps(none, true).find((s) => s.key === "workspace");
  assert.equal(workspace?.title, "Set up a place to work");
  assert.equal(
    workspace?.line,
    START_STEPS.find((s) => s.key === "workspace")?.line,
  );
});

test("a build without raises words the idea row without backing", () => {
  const idea = startSteps(none, false).find((s) => s.key === "idea");
  assert.equal(idea?.line, "See who wants to help.");
});

test("a build that opens projects with a pot leaves out the old sale's steps, and still marks the next one", () => {
  const steps = startSteps(none, true, false);
  assert.deepEqual(
    steps.map((s) => s.key),
    ["workspace", "idea"],
  );
  assert.equal(steps.find((s) => s.next)?.key, "workspace");
  // A sale published before the pot came still ticks the idea step; nothing points at a raise.
  const afterSale = startSteps(
    { madeProject: true, hasIdea: false, hasSale: true },
    true,
    false,
  );
  assert.deepEqual(
    afterSale.map((s) => [s.key, s.done]),
    [
      ["workspace", true],
      ["idea", true],
    ],
  );
  assert.equal(
    afterSale.some((s) => s.next),
    false,
  );
  // Without raises it was the idea step alone already.
  assert.deepEqual(
    startSteps(none, false, false).map((s) => s.key),
    ["idea"],
  );
});
