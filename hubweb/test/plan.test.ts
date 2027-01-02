import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PLAN_STALE_NOTICE,
  derivePlanPhase,
  describePlanError,
  describeRevisionPlan,
  formatPlanCoords,
  formatPlanNumber,
  planCardModel,
  planConfirmText,
  planCountLine,
  planDiffLines,
  planIsStale,
  planNeedsClear,
  planProviderBadge,
  revisionPlanTitle,
} from "../src/plan.ts";
import type { HubPlan, HubPlanDiff } from "../src/protocol.ts";

const PLAN_ID = "plan-0123456789abcdef";

const DIFF: HubPlanDiff = {
  added: [
    {
      tempId: "new-1",
      kind: "cube",
      x: 1.5,
      z: -2,
      yaw: 0,
      scale: 1,
      color: "#3b82f6",
    },
  ],
  removed: [{ id: "seed-tree-sw", kind: "tree", x: -17, z: 12 }],
  changed: [
    {
      id: "seed-bench-w",
      kind: "bench",
      before: { x: -5, z: 2, yaw: 90, scale: 1, color: "#8b5e3c" },
      after: { x: -5, z: 2, yaw: 90, scale: 1, color: "#3b82f6" },
      fields: ["color"],
    },
  ],
  propCountBefore: 8,
  propCountAfter: 8,
};

function plan(overrides: Partial<HubPlan> = {}): HubPlan {
  return {
    planId: PLAN_ID,
    baseRevision: 3,
    baseStateHash: "a".repeat(64),
    prompt: "make the benches blue",
    status: "ready",
    ops: [{ op: "setProp", id: "seed-bench-w", color: "#3b82f6" }],
    summary: "Makes the benches blue.",
    notes: ["Matched the two benches."],
    provider: "deterministic",
    confidence: 1,
    createdAt: 1767312000,
    expiresAt: 1767312120,
    requiresConfirm: false,
    diff: DIFF,
    previewProps: [],
    warnings: [],
    ...overrides,
  };
}

test("planDiffLines renders added, removed and changed entries with kind and coordinates", () => {
  const lines = planDiffLines(DIFF);
  assert.deepEqual(lines, [
    { kind: "added", text: "+ cube at (1.5, -2)" },
    { kind: "removed", text: "− tree seed-tree-sw at (-17, 12)" },
    { kind: "changed", text: "~ bench seed-bench-w: colour #8b5e3c → #3b82f6" },
  ]);
  assert.equal(planCountLine(DIFF), "Props 8 → 8");

  const moved = planDiffLines({
    added: [],
    removed: [],
    changed: [
      {
        id: "prop-1",
        kind: "pillar",
        before: { x: 1, z: 2, yaw: 0, scale: 1, color: "#111111" },
        after: { x: 1, z: 4, yaw: 45, scale: 1.5, color: "#111111" },
        fields: ["z", "yaw", "scale"],
      },
    ],
    propCountBefore: 2,
    propCountAfter: 2,
  });
  assert.equal(
    moved[0]?.text,
    "~ pillar prop-1: position (1, 2) → (1, 4), yaw 0° → 45°, scale 1 → 1.5",
  );
  assert.equal(formatPlanNumber(-0), "0");
  assert.equal(formatPlanNumber(2.675), "2.68");
  assert.equal(formatPlanCoords(0, -0.004), "(0, 0)");
});

test("planProviderBadge labels the deterministic and LLM planners", () => {
  assert.equal(
    planProviderBadge({ provider: "deterministic", confidence: 1 }),
    "Instant parser · exact",
  );
  assert.equal(
    planProviderBadge({ provider: "deterministic", confidence: 0.9 }),
    "Instant parser · 90 %",
  );
  assert.equal(
    planProviderBadge({ provider: "llm", confidence: 0.86 }),
    "AI plan · 86 %",
  );
  assert.equal(
    planProviderBadge({ provider: "llm", confidence: 2 }),
    "AI plan · 100 %",
  );
});

test("planConfirmText names the removed props and original seeds", () => {
  assert.equal(
    planConfirmText({
      confidence: 0.9,
      diff: {
        added: [],
        removed: [
          { id: "seed-tree-sw", kind: "tree", x: 1, z: 1 },
          { id: "seed-tree-se", kind: "tree", x: 2, z: 2 },
        ],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 6,
      },
    }),
    "This removes 2 props, including 2 original seeds. Apply anyway?",
  );
  assert.equal(
    planConfirmText({
      confidence: 0.9,
      diff: {
        added: [],
        removed: [
          { id: "seed-bench-w", kind: "bench", x: 1, z: 1 },
          { id: "prop-1", kind: "cube", x: 2, z: 2 },
        ],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 6,
      },
    }),
    "This removes 2 props, including 1 original seed. Apply anyway?",
  );
  assert.equal(
    planConfirmText({
      confidence: 0.9,
      diff: {
        added: [],
        removed: [{ id: "seed-bench-w", kind: "bench", x: 1, z: 1 }],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 7,
      },
    }),
    "This removes 1 prop, including an original seed. Apply anyway?",
  );
  assert.equal(
    planConfirmText({
      confidence: 0.9,
      diff: {
        added: [],
        removed: [{ id: "prop-2", kind: "cube", x: 1, z: 1 }],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 7,
      },
    }),
    "This removes 1 prop. Apply anyway?",
  );
  assert.equal(
    planConfirmText({
      confidence: 0.7,
      diff: {
        added: [],
        removed: [],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 8,
      },
    }),
    "The planner is only 70% sure about this plan. Apply anyway?",
  );
});

test("describePlanError maps codes to readable copy and prefers local lifecycle copy", () => {
  assert.equal(
    describePlanError(
      "plan_stale",
      "The world changed since this plan was made (now revision 4). Ask again.",
    ),
    PLAN_STALE_NOTICE,
  );
  assert.equal(
    describePlanError("plan_expired", "server wording"),
    "That plan expired. Ask again.",
  );
  assert.equal(
    describePlanError("plan_not_found"),
    "That plan no longer exists. Ask again.",
  );
  assert.equal(
    describePlanError("planner_http_503", "boom"),
    "The planner service returned an error (HTTP 503). Try again.",
  );
  assert.equal(
    describePlanError(
      "use_rollback_command",
      "Use the undo or rollback command instead; plans cannot roll back the world.",
    ),
    "Use undo or Restore in World history — plans cannot roll back the world.",
  );
  assert.equal(
    describePlanError(
      "unrecognized_prompt",
      "Unrecognized prompt. Try: place bench at 4 -3.",
    ),
    "Unrecognized prompt. Try: place bench at 4 -3.",
  );
  assert.equal(
    describePlanError(
      "plan_too_destructive",
      "That plan would remove too many props.",
    ),
    "That plan would remove too many props.",
  );
  assert.equal(
    describePlanError("something_new", "Custom host message"),
    "Custom host message",
  );
  assert.equal(
    describePlanError("something_new"),
    "The plan failed. Try again.",
  );
  assert.equal(describePlanError(), "The plan failed. Try again.");
});

test("planIsStale and planNeedsClear fence plans to their base revision", () => {
  assert.equal(planIsStale(plan({ baseRevision: 3 }), 3), false);
  assert.equal(planIsStale(plan({ baseRevision: 3 }), 4), true);
  assert.equal(planIsStale(plan({ baseRevision: 3, stale: true }), 3), true);

  assert.equal(planNeedsClear(null, 3, 4), false);
  assert.equal(planNeedsClear(plan({ baseRevision: 3 }), 3, 3), false);
  assert.equal(planNeedsClear(plan({ baseRevision: 3 }), 3, 4), true);
  assert.equal(
    planNeedsClear(plan({ baseRevision: 3, stale: true }), 4, 5),
    true,
  );
  assert.equal(planNeedsClear(plan({ baseRevision: 4 }), 3, 4), false);
});

test("derivePlanPhase picks the plan card state", () => {
  const base = {
    plan: null,
    thinking: false,
    stale: false,
    error: null,
    notice: null,
  };
  assert.equal(derivePlanPhase(base), "idle");
  assert.equal(derivePlanPhase({ ...base, thinking: true }), "thinking");
  assert.equal(derivePlanPhase({ ...base, error: "bad" }), "error");
  assert.equal(
    derivePlanPhase({ ...base, notice: PLAN_STALE_NOTICE }),
    "notice",
  );
  assert.equal(
    derivePlanPhase({ ...base, plan: plan(), error: "retry me" }),
    "ready",
  );
  assert.equal(
    derivePlanPhase({ ...base, plan: plan(), stale: true }),
    "stale",
  );
  assert.equal(
    derivePlanPhase({ ...base, plan: plan({ status: "needs_clarification" }) }),
    "clarify",
  );
});

test("planCardModel and provenance labels drive the plan card and history", () => {
  const model = planCardModel(plan({ requiresConfirm: true }), 3);
  assert.equal(model.badge, "Instant parser · exact");
  assert.equal(model.summary, "Makes the benches blue.");
  assert.equal(model.countLine, "Props 8 → 8");
  assert.equal(model.diffLines.length, 3);
  assert.equal(model.requiresConfirm, true);
  assert.match(
    model.confirmText ?? "",
    /This removes 1 prop, including an original seed/,
  );
  assert.equal(model.stale, false);
  assert.equal(model.isClarify, false);

  const clarify = planCardModel(
    plan({
      status: "needs_clarification",
      question: "What would you like to change?",
      suggestions: ["Make the benches blue"],
      provider: "llm",
      confidence: 0.5,
    }),
    3,
  );
  assert.equal(clarify.badge, "Needs clarification");
  assert.equal(clarify.question, "What would you like to change?");
  assert.deepEqual(clarify.suggestions, ["Make the benches blue"]);
  assert.equal(clarify.confirmText, null);

  const stale = planCardModel(plan({ baseRevision: 2 }), 4);
  assert.equal(stale.stale, true);

  assert.equal(
    describeRevisionPlan({
      planId: PLAN_ID,
      provider: "llm",
      confidence: 0.86,
    }),
    "AI plan",
  );
  assert.equal(
    describeRevisionPlan({
      planId: PLAN_ID,
      provider: "deterministic",
      confidence: 1,
    }),
    "Template plan",
  );
  assert.equal(
    revisionPlanTitle({
      planId: PLAN_ID,
      provider: "llm",
      model: "fake-model",
      confidence: 0.86,
    }),
    "AI plan (fake-model) · 86% confidence",
  );
});
