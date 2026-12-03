import assert from "node:assert/strict";
import test from "node:test";

import { needLabel, needLine } from "./need-lines.ts";

const C = "37001:abc:demo";

test("each need is one short line with one word on its button", () => {
  const cases = [
    [
      { kind: "check", coordinate: C, taskId: "t", what: "Record it" },
      "Record it",
      "Check",
    ],
    [
      { kind: "offers", coordinate: C, updateId: "u", count: 1 },
      "1 offer",
      "Reply",
    ],
    [
      { kind: "offers", coordinate: C, updateId: "u", count: 3 },
      "3 offers",
      "Reply",
    ],
    [
      { kind: "task-yes", coordinate: C, taskId: "t", what: "Draw it" },
      "Draw it",
      "Answer",
    ],
    [{ kind: "invitation", coordinate: C }, "Join the team", "Answer"],
    [
      {
        kind: "task-due",
        coordinate: C,
        taskId: "t",
        what: "Ship",
        due: "2026-01-01",
        late: true,
      },
      "Late: Ship",
      "Open",
    ],
    [
      {
        kind: "task-due",
        coordinate: C,
        taskId: "t",
        what: "Ship",
        due: "2026-01-01",
        late: false,
      },
      "Due soon: Ship",
      "Open",
    ],
    [{ kind: "update-due", coordinate: C, days: 9 }, "Update due", "Post"],
    [{ kind: "leave-by", coordinate: C, leaveBy: 5 }, "Stay or leave", "Open"],
    [{ kind: "round-claim", coordinate: C }, "Backing is open", "Open"],
  ];
  for (const [need, text, action] of cases) {
    const line = needLine(need);
    assert.equal(line.text, text);
    assert.equal(line.action, action);
    assert.ok(line.text.length < 100);
  }
});

test("the spoken name starts with the kind and the project, so it never matches a card's own button", () => {
  const need = { kind: "check", coordinate: C, taskId: "t", what: "Record it" };
  assert.equal(
    needLabel(need, "Nebula"),
    "Needs you: Check, Nebula - Record it",
  );
  assert.equal(
    needLabel({ kind: "invitation", coordinate: C }, "Dune"),
    "Needs you: Answer, Dune",
  );
});

test("a yes-or-no task keeps its kind in a chip and in the spoken name", () => {
  const need = {
    kind: "task-yes",
    coordinate: C,
    taskId: "t",
    what: "Draw it",
  };
  assert.equal(needLine(need).tag, "Yes or no");
  assert.equal(
    needLine({ kind: "check", coordinate: C, taskId: "t", what: "x" }).tag,
    null,
  );
  assert.equal(
    needLabel(need, "Nebula"),
    "Needs you: Answer, Nebula - Yes or no: Draw it",
  );
});

test("an offer says what it answers when the page knows the request, and only the count when it does not", () => {
  const offer = { kind: "offers", coordinate: C, updateId: "u", count: 1 };
  assert.equal(
    needLine(offer, "Someone to test on an old phone.").text,
    "1 offer: Someone to test on an old phone.",
  );
  assert.equal(
    needLine({ ...offer, count: 2 }, "Two testers.").text,
    "2 offers: Two testers.",
  );
  assert.equal(needLine(offer, "   ").text, "1 offer");
  assert.equal(needLine(offer, null).text, "1 offer");
  assert.equal(
    needLabel(offer, "Nebula", "Someone to test."),
    "Needs you: Reply, Nebula - Someone to test.",
  );
});
