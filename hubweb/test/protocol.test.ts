import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUB_EMOTES,
  HUB_REACTIONS,
  clampToBounds,
  describePromptFailure,
  describeRevision,
  hubWorldInfoFromEntry,
  inviteOutcome,
  isHubEmote,
  isHubReaction,
  parseApplyPlanOutcome,
  parseCancelPlanOutcome,
  parseCommandResult,
  parseInterest,
  parsePlan,
  parsePlanDiff,
  parsePlanPromptOutcome,
  parseProp,
  parseWorldEvent,
  portalOutcome,
  promptOutcome,
  rollbackOutcome,
  type HubHistoryEntry,
} from "../src/protocol.ts";

const PUBKEY_A = "a".repeat(64);
const PUBKEY_B = "b".repeat(64);

const PROP = {
  id: "prop-1",
  kind: "bench",
  x: 4,
  z: -3,
  yaw: 90,
  scale: 1,
  color: "#8b5a2b",
};

const PORTAL = {
  id: "portal-arena",
  label: "The Arena",
  x: -10,
  z: 2,
  yaw: 45,
  target: {
    kind: "play",
    gameName: "arena-fps",
    url: "https://play.example/arena",
  },
};

const HISTORY: HubHistoryEntry[] = [
  {
    revision: 0,
    at: 1767312000,
    authorPubkey: PUBKEY_A,
    authorName: "Seed",
    opCount: 0,
  },
  {
    revision: 1,
    at: 1767312060,
    authorPubkey: PUBKEY_B,
    authorName: "Traveler",
    prompt: "place bench at 4 -3",
    opCount: 1,
  },
];

function interestPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    tick: 42,
    worldTimeSeconds: 4.2,
    serverTime: 1767312100,
    worldId: "commons",
    shardId: "main",
    self: { pubkey: PUBKEY_A, name: "Alice", x: 1, z: 2, yaw: 0 },
    players: [{ pubkey: PUBKEY_B, name: "Bob", x: -3, z: 5, yaw: 180 }],
    props: [PROP],
    portals: [PORTAL],
    revision: 1,
    history: HISTORY,
    ...overrides,
  };
}

test("parseInterest reads the full hub interest payload", () => {
  const parsed = parseInterest(interestPayload());
  assert.ok(parsed);
  assert.equal(parsed.worldId, "commons");
  assert.equal(parsed.tick, 42);
  assert.equal(parsed.revision, 1);
  assert.deepEqual(parsed.self, {
    pubkey: PUBKEY_A,
    name: "Alice",
    x: 1,
    z: 2,
    yaw: 0,
  });
  assert.equal(parsed.players.length, 1);
  assert.equal(parsed.players[0]?.name, "Bob");
  assert.equal(parsed.props.length, 1);
  assert.equal(parsed.props[0]?.kind, "bench");
  assert.equal(parsed.portals.length, 1);
  assert.equal(parsed.portals[0]?.target.gameName, "arena-fps");
  assert.equal(parsed.history.length, 2);
  assert.equal(parsed.history[1]?.prompt, "place bench at 4 -3");
});

test("parseInterest rejects a payload without a self view and tolerates bad rows", () => {
  assert.equal(parseInterest(null), null);
  assert.equal(parseInterest({ players: [] }), null);
  const parsed = parseInterest(
    interestPayload({
      players: [
        { pubkey: "bad" },
        { pubkey: PUBKEY_B, name: "Bob", x: 0, z: 0, yaw: 0 },
      ],
      props: [{ id: "x", kind: "dragon", x: 0, z: 0 }, PROP],
      portals: [{ id: "broken" }, PORTAL],
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.players.length, 2);
  assert.equal(parsed.props.length, 1);
  assert.equal(parsed.portals.length, 1);
});

test("parseProp validates kind, clamps scale and falls back on an invalid color", () => {
  const parsed = parseProp({ ...PROP, kind: "tree", scale: 99, color: "red" });
  assert.ok(parsed);
  assert.equal(parsed.kind, "tree");
  assert.equal(parsed.scale, 3);
  assert.equal(parsed.color, "#a8b3c7");
  assert.equal(parseProp({ ...PROP, kind: "not-a-kind" }), null);
  assert.equal(parseProp({ ...PROP, x: Number.NaN }), null);
});

test("parseWorldEvent accepts wrapped and flat chat/revision events", () => {
  const wrappedChat = parseWorldEvent({
    type: "hub:chat",
    data: { from: PUBKEY_A, name: "Alice", text: "hello", at: 1767312200 },
  });
  assert.ok(wrappedChat && wrappedChat.type === "hub:chat");
  assert.equal(wrappedChat.chat.text, "hello");
  assert.equal(wrappedChat.chat.from, PUBKEY_A);

  const flatChat = parseWorldEvent({
    type: "hub:chat",
    from: PUBKEY_B,
    name: "Bob",
    text: "hi",
    at: 1767312201,
  });
  assert.ok(flatChat && flatChat.type === "hub:chat");
  assert.equal(flatChat.chat.name, "Bob");

  const wrappedRevision = parseWorldEvent({
    type: "hub:revision",
    data: {
      revision: 4,
      authorPubkey: PUBKEY_A,
      authorName: "Alice",
      prompt: "undo",
      opCount: 1,
      rollbackOf: 2,
    },
  });
  assert.ok(wrappedRevision && wrappedRevision.type === "hub:revision");
  assert.equal(wrappedRevision.revision.revision, 4);
  assert.equal(wrappedRevision.revision.rollbackOf, 2);

  const flatRevision = parseWorldEvent({
    type: "hub:revision",
    revision: 5,
    authorPubkey: PUBKEY_A,
    opCount: 0,
  });
  assert.ok(flatRevision && flatRevision.type === "hub:revision");
  assert.equal(flatRevision.revision.revision, 5);
  assert.equal(flatRevision.revision.authorName, "aaaaaaaa…");
});

test("promptOutcome reads nested success and both failure shapes", () => {
  const success = promptOutcome(
    parseCommandResult({
      ok: true,
      commandId: "c1",
      result: { ok: true, revision: 3, ops: [{ op: "placeProp" }] },
    }),
  );
  assert.equal(success.ok, true);
  assert.equal(success.revision, 3);
  assert.equal(success.ops?.length, 1);

  const nestedFailure = promptOutcome(
    parseCommandResult({
      ok: true,
      result: {
        ok: false,
        reason: "unrecognized_prompt",
        message: "Say place…",
      },
    }),
  );
  assert.equal(nestedFailure.ok, false);
  assert.equal(nestedFailure.reason, "unrecognized_prompt");
  assert.equal(nestedFailure.message, "Say place…");

  const topFailure = promptOutcome(
    parseCommandResult({
      ok: false,
      error: "Unrecognized prompt",
      code: "unrecognized_prompt",
    }),
  );
  assert.equal(topFailure.ok, false);
  assert.equal(topFailure.reason, "unrecognized_prompt");
  assert.equal(topFailure.message, "Unrecognized prompt");
  assert.match(describePromptFailure(topFailure), /Unrecognized prompt/);
  assert.match(
    describePromptFailure({ reason: "unrecognized_prompt" }),
    /place <kind> at <x> <z>/,
  );
});

test("rollbackOutcome and portalOutcome read the host results", () => {
  const rolledBack = rollbackOutcome(
    parseCommandResult({
      ok: true,
      result: { ok: true, revision: 6, rollbackOf: 4 },
    }),
  );
  assert.equal(rolledBack.ok, true);
  assert.equal(rolledBack.revision, 6);

  const rollbackRefused = rollbackOutcome(
    parseCommandResult({
      ok: false,
      error: "Unknown revision",
      code: "revision_unknown",
    }),
  );
  assert.equal(rollbackRefused.ok, false);
  assert.equal(rollbackRefused.reason, "revision_unknown");

  const portal = portalOutcome(
    parseCommandResult({
      ok: true,
      result: {
        ok: true,
        portal: {
          id: "portal-arena",
          label: "The Arena",
          target: PORTAL.target,
        },
      },
    }),
  );
  assert.equal(portal.ok, true);
  assert.equal(portal.portal?.target.url, "https://play.example/arena");

  const unknown = portalOutcome(
    parseCommandResult({
      ok: false,
      error: "No such portal",
      code: "portal_unknown",
    }),
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "portal_unknown");

  const missingTarget = portalOutcome(
    parseCommandResult({ ok: true, result: { ok: true } }),
  );
  assert.equal(missingTarget.ok, false);
  assert.equal(missingTarget.reason, "portal_unknown");
});

test("hubWorldInfoFromEntry reads /worlds fields and falls back to the manifest gameplay block", () => {
  const info = hubWorldInfoFromEntry({
    worldId: "commons",
    name: "The Commons",
    kind: "hub",
    spawn: { x: 2, z: -1, yaw: 15 },
    bounds: { minX: -20, maxX: 20, minZ: -18, maxZ: 18 },
    props: [PROP],
    portals: [PORTAL],
    revision: 2,
  });
  assert.deepEqual(info.spawn, { x: 2, z: -1, yaw: 15 });
  assert.deepEqual(info.bounds, { minX: -20, maxX: 20, minZ: -18, maxZ: 18 });
  assert.equal(info.props.length, 1);
  assert.equal(info.portals.length, 1);
  assert.equal(info.revision, 2);

  const fallback = hubWorldInfoFromEntry({
    worldId: "commons",
    name: "The Commons",
    kind: "hub",
    manifest: {
      gameplay: {
        spawn: { x: 3, z: 4 },
        bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
        portals: [
          {
            id: "p1",
            label: "Only label",
            target: { kind: "play", gameName: "game", url: "https://x.test" },
          },
        ],
      },
    },
  });
  assert.deepEqual(fallback.spawn, { x: 3, z: 4, yaw: 0 });
  assert.equal(fallback.portals.length, 0);
  assert.equal(hubWorldInfoFromEntry(null).bounds.minX, -24);
});

test("describeRevision and clampToBounds", () => {
  const [seed, edited] = HISTORY;
  assert.ok(seed && edited);
  assert.equal(describeRevision(seed), "Seed world");
  assert.equal(describeRevision(edited), "“place bench at 4 -3”");
  assert.equal(
    describeRevision({
      revision: 2,
      at: 0,
      authorPubkey: PUBKEY_A,
      authorName: "A",
      rollbackOf: 0,
      opCount: 0,
    }),
    "Restored revision r0",
  );
  assert.deepEqual(
    clampToBounds(30, -30, { minX: -24, maxX: 24, minZ: -24, maxZ: 24 }),
    { x: 24, z: -24 },
  );
});

const PLAN_ID = "plan-0123456789abcdef";
const PLAN_DIFF = {
  added: [
    {
      tempId: "new-1",
      kind: "cube",
      x: 1.5,
      z: -2,
      yaw: 90,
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

function readyPlanPayload(overrides: Record<string, unknown> = {}) {
  return {
    planId: PLAN_ID,
    baseRevision: 3,
    baseStateHash: "a".repeat(64),
    prompt: "make the benches blue",
    status: "ready",
    ops: [
      { op: "setProp", id: "seed-bench-w", color: "#3b82f6" },
      { op: "setProp", id: "seed-bench-e", color: "#3b82f6" },
    ],
    summary: "Makes the benches blue.",
    notes: ["Matched the two benches."],
    provider: "deterministic",
    confidence: 0.9,
    createdAt: 1767312000,
    expiresAt: 1767312120,
    requiresConfirm: false,
    diff: PLAN_DIFF,
    previewProps: [
      { ...PROP, id: "seed-bench-w", color: "#3b82f6" },
      { ...PROP, id: "new-1", kind: "cube", x: 1.5, z: -2, color: "#3b82f6" },
    ],
    warnings: [],
    ...overrides,
  };
}

test("parsePlanDiff parses rows, drops malformed ones and derives missing fields", () => {
  const diff = parsePlanDiff(PLAN_DIFF);
  assert.ok(diff);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0]?.tempId, "new-1");
  assert.equal(diff.added[0]?.kind, "cube");
  assert.equal(diff.removed[0]?.id, "seed-tree-sw");
  assert.deepEqual(diff.changed[0]?.fields, ["color"]);
  assert.equal(diff.changed[0]?.after.color, "#3b82f6");
  assert.equal(diff.propCountBefore, 8);
  assert.equal(diff.propCountAfter, 8);

  assert.equal(parsePlanDiff(null), null);
  assert.equal(parsePlanDiff([]), null);
  assert.equal(parsePlanDiff("nope"), null);

  const messy = parsePlanDiff({
    added: [
      null,
      { tempId: "new-1", kind: "dragon", x: 0, z: 0 },
      { tempId: "new-2", kind: "sphere", x: "NaN", z: 0 },
      { tempId: "new-3", kind: "sphere", x: 2, z: 3, scale: 99, color: "red" },
    ],
    removed: [
      { id: "seed-x", kind: "tree" },
      { id: "ok", kind: "tree", x: 1, z: 2 },
    ],
    changed: [
      { id: "x", kind: "bench", before: "bad", after: "bad" },
      {
        id: "seed-bench-w",
        kind: "bench",
        before: { x: -5, z: 2, yaw: 90, scale: 1, color: "#8b5e3c" },
        after: { x: -3, z: 2, yaw: 90, scale: 2, color: "#8b5e3c" },
        fields: ["bogus", "x", "x"],
      },
    ],
    propCountBefore: 3,
  });
  assert.ok(messy);
  assert.equal(messy.added.length, 1);
  assert.equal(messy.added[0]?.scale, 3);
  assert.equal(messy.added[0]?.color, "#a8b3c7");
  assert.equal(messy.removed.length, 1);
  assert.equal(messy.changed.length, 1);
  assert.deepEqual(messy.changed[0]?.fields, ["x"]);
  assert.equal(messy.propCountBefore, 3);
  assert.equal(messy.propCountAfter, 3);

  const derived = parsePlanDiff({
    changed: [
      {
        id: "seed-bench-w",
        kind: "bench",
        before: { x: 1, z: 2, yaw: 0, scale: 1, color: "#111111" },
        after: { x: 1, z: 2, yaw: 180, scale: 1.5, color: "#222222" },
      },
    ],
  });
  assert.ok(derived);
  assert.deepEqual(derived.changed[0]?.fields, ["yaw", "scale", "color"]);
});

test("parsePlan accepts ready and clarification plans and rejects malformed ones", () => {
  const ready = parsePlan(readyPlanPayload());
  assert.ok(ready);
  assert.equal(ready.planId, PLAN_ID);
  assert.equal(ready.status, "ready");
  assert.equal(ready.provider, "deterministic");
  assert.equal(ready.confidence, 0.9);
  assert.equal(ready.ops.length, 2);
  assert.equal(ready.previewProps.length, 2);
  assert.equal(ready.requiresConfirm, false);
  assert.equal(ready.stale, undefined);

  const clarify = parsePlan(
    readyPlanPayload({
      status: "needs_clarification",
      ops: [],
      question: "What would you like to change?",
      suggestions: ["Make the benches blue", "", "Remove all the trees"],
      diff: {
        added: [],
        removed: [],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 8,
      },
      previewProps: [],
      confidence: 0.5,
    }),
  );
  assert.ok(clarify);
  assert.equal(clarify.status, "needs_clarification");
  assert.equal(clarify.question, "What would you like to change?");
  assert.deepEqual(clarify.suggestions, [
    "Make the benches blue",
    "Remove all the trees",
  ]);

  const llm = parsePlan(
    readyPlanPayload({
      provider: "llm",
      model: "fake-model",
      stale: true,
      confidence: 1.5,
    }),
  );
  assert.ok(llm);
  assert.equal(llm.model, "fake-model");
  assert.equal(llm.stale, true);
  assert.equal(llm.confidence, 1);
  assert.equal(
    parsePlan(readyPlanPayload({ provider: "deterministic", model: "x" }))
      ?.model,
    undefined,
  );

  const derivedConfirm = parsePlan(
    readyPlanPayload({
      requiresConfirm: undefined,
      confidence: 0.7,
      diff: {
        added: [],
        removed: [
          { id: "seed-tree-sw", kind: "tree", x: -17, z: 12 },
          { id: "seed-tree-se", kind: "tree", x: 17, z: 12 },
        ],
        changed: [],
        propCountBefore: 8,
        propCountAfter: 6,
      },
    }),
  );
  assert.ok(derivedConfirm);
  assert.equal(derivedConfirm.requiresConfirm, true);

  for (const bad of [
    null,
    undefined,
    "plan",
    [],
    {},
    readyPlanPayload({ planId: "" }),
    readyPlanPayload({ baseRevision: "3" }),
    readyPlanPayload({ status: "pending" }),
    readyPlanPayload({ provider: "magic" }),
    readyPlanPayload({ diff: null }),
  ]) {
    assert.equal(parsePlan(bad), null);
  }
});

test("parsePlanPromptOutcome reads ready, pending, flat and failure shapes", () => {
  const ready = parsePlanPromptOutcome(
    parseCommandResult({
      ok: true,
      commandId: "c1",
      status: "ready",
      plan: readyPlanPayload(),
      result: { ok: true, status: "ready", plan: readyPlanPayload() },
    }),
  );
  assert.equal(ready.ok, true);
  assert.ok(ready.ok && ready.status === "ready");
  if (ready.ok && ready.status === "ready") {
    assert.equal(ready.plan.planId, PLAN_ID);
  }

  const pending = parsePlanPromptOutcome(
    parseCommandResult({
      ok: true,
      commandId: "c2",
      result: { ok: true, status: "pending", planId: PLAN_ID },
    }),
  );
  assert.deepEqual(pending, { ok: true, status: "pending", planId: PLAN_ID });

  const flatPending = parsePlanPromptOutcome(
    parseCommandResult({ ok: true, status: "pending", planId: PLAN_ID }),
  );
  assert.deepEqual(flatPending, {
    ok: true,
    status: "pending",
    planId: PLAN_ID,
  });

  const failed = parsePlanPromptOutcome(
    parseCommandResult({
      ok: false,
      error: "Use the undo command instead.",
      code: "use_rollback_command",
      reason: "use_rollback_command",
    }),
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "use_rollback_command");
  assert.equal(failed.message, "Use the undo command instead.");

  const unreadable = parsePlanPromptOutcome(
    parseCommandResult({
      ok: true,
      result: { ok: true, status: "ready", plan: { planId: "x" } },
    }),
  );
  assert.equal(unreadable.ok, false);
  assert.equal(unreadable.reason, "invalid_plan_response");

  const noStatus = parsePlanPromptOutcome(
    parseCommandResult({ ok: true, result: { ok: true } }),
  );
  assert.equal(noStatus.ok, false);
});

test("parseApplyPlanOutcome and parseCancelPlanOutcome read host results", () => {
  const applied = parseApplyPlanOutcome(
    parseCommandResult({
      ok: true,
      commandId: "a1",
      revision: 4,
      ops: [{ op: "setProp", id: "seed-bench-w", color: "#3b82f6" }],
      planId: PLAN_ID,
      summary: "Makes the benches blue.",
      plan: {
        planId: PLAN_ID,
        provider: "deterministic",
        confidence: 1,
      },
      result: {
        ok: true,
        revision: 4,
        ops: [{ op: "setProp", id: "seed-bench-w", color: "#3b82f6" }],
        planId: PLAN_ID,
        summary: "Makes the benches blue.",
        plan: { planId: PLAN_ID, provider: "deterministic", confidence: 1 },
      },
    }),
  );
  assert.equal(applied.ok, true);
  if (applied.ok) {
    assert.equal(applied.revision, 4);
    assert.equal(applied.ops.length, 1);
    assert.equal(applied.planId, PLAN_ID);
    assert.equal(applied.summary, "Makes the benches blue.");
    assert.equal(applied.plan?.provider, "deterministic");
  }

  const flat = parseApplyPlanOutcome(
    parseCommandResult({ ok: true, revision: 5, ops: [], planId: PLAN_ID }),
  );
  assert.equal(flat.ok, true);
  if (flat.ok) {
    assert.equal(flat.revision, 5);
    assert.deepEqual(flat.ops, []);
  }

  const stale = parseApplyPlanOutcome(
    parseCommandResult({
      ok: false,
      error:
        "The world changed since this plan was made (now revision 4). Ask again.",
      code: "plan_stale",
      reason: "plan_stale",
    }),
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, "plan_stale");
  assert.match(stale.message ?? "", /world changed/);

  const cancelled = parseCancelPlanOutcome(
    parseCommandResult({
      ok: true,
      result: { ok: true, planId: PLAN_ID, cancelled: true },
    }),
  );
  assert.deepEqual(cancelled, {
    ok: true,
    planId: PLAN_ID,
    cancelled: true,
    alreadyApplied: false,
  });

  const already = parseCancelPlanOutcome(
    parseCommandResult({
      ok: true,
      planId: PLAN_ID,
      cancelled: false,
      alreadyApplied: true,
    }),
  );
  assert.equal(already.ok, true);
  if (already.ok) {
    assert.equal(already.cancelled, false);
    assert.equal(already.alreadyApplied, true);
  }

  const cancelFailed = parseCancelPlanOutcome(
    parseCommandResult({
      ok: false,
      error: "That plan belongs to another player.",
      code: "plan_not_owner",
    }),
  );
  assert.equal(cancelFailed.ok, false);
  assert.equal(cancelFailed.reason, "plan_not_owner");
});

test("parseWorldEvent accepts hub:plan and revision plan provenance, ignoring malformed events", () => {
  const ready = parseWorldEvent({
    type: "hub:plan",
    data: { planId: PLAN_ID, status: "ready", plan: readyPlanPayload() },
  });
  assert.ok(ready && ready.type === "hub:plan");
  if (ready && ready.type === "hub:plan") {
    assert.equal(ready.planId, PLAN_ID);
    assert.equal(ready.status, "ready");
    if (ready.status === "ready")
      assert.equal(ready.plan.summary, "Makes the benches blue.");
  }

  const failed = parseWorldEvent({
    type: "hub:plan",
    data: {
      planId: PLAN_ID,
      status: "failed",
      code: "planner_timeout",
      error: "The planner took too long. Try again or rephrase.",
    },
  });
  assert.ok(failed && failed.type === "hub:plan");
  if (failed && failed.type === "hub:plan" && failed.status === "failed") {
    assert.equal(failed.code, "planner_timeout");
    assert.equal(
      failed.error,
      "The planner took too long. Try again or rephrase.",
    );
  }

  const flat = parseWorldEvent({
    type: "hub:plan",
    planId: PLAN_ID,
    status: "failed",
    code: "planner_http_500",
    error: "boom",
  });
  assert.ok(flat && flat.type === "hub:plan" && flat.status === "failed");

  assert.equal(
    parseWorldEvent({
      type: "hub:plan",
      data: { planId: PLAN_ID, status: "ready", plan: { planId: "other" } },
    }),
    null,
  );
  assert.equal(
    parseWorldEvent({
      type: "hub:plan",
      data: { planId: "", status: "failed", code: "x" },
    }),
    null,
  );
  assert.equal(
    parseWorldEvent({
      type: "hub:plan",
      data: { planId: PLAN_ID, status: "weird" },
    }),
    null,
  );
  assert.equal(parseWorldEvent(null), null);

  const revisionEvent = parseWorldEvent({
    type: "hub:revision",
    data: {
      revision: 4,
      authorPubkey: PUBKEY_A,
      authorName: "Alice",
      prompt: "make the benches blue",
      opCount: 2,
      plan: {
        planId: PLAN_ID,
        provider: "llm",
        model: "fake-model",
        confidence: 0.86,
      },
    },
  });
  assert.ok(revisionEvent && revisionEvent.type === "hub:revision");
  if (revisionEvent && revisionEvent.type === "hub:revision") {
    assert.equal(revisionEvent.revision.plan?.provider, "llm");
    assert.equal(revisionEvent.revision.plan?.model, "fake-model");
    assert.equal(revisionEvent.revision.plan?.confidence, 0.86);
  }

  const parsedInterest = parseInterest(
    interestPayload({
      history: [
        ...HISTORY,
        {
          revision: 2,
          at: 1767312100,
          authorPubkey: PUBKEY_A,
          authorName: "Alice",
          prompt: "make the benches blue",
          opCount: 2,
          plan: { planId: PLAN_ID, provider: "deterministic", confidence: 1 },
        },
        {
          revision: 3,
          at: 1767312110,
          authorPubkey: PUBKEY_A,
          authorName: "Alice",
          opCount: 1,
          plan: { planId: PLAN_ID, provider: "magic", confidence: 1 },
        },
      ],
    }),
  );
  assert.ok(parsedInterest);
  assert.equal(parsedInterest.history.length, 4);
  assert.equal(parsedInterest.history[2]?.plan?.provider, "deterministic");
  assert.equal(parsedInterest.history[3]?.plan, undefined);
});

test("hub emote/react allowlists and event parsers match the host contract", () => {
  assert.deepEqual([...HUB_EMOTES], ["wave", "dance", "cheer", "sit", "point"]);
  assert.deepEqual([...HUB_REACTIONS], ["👍", "🔥", "❤️", "😂", "👋"]);
  const heart = HUB_REACTIONS[2] ?? "";
  assert.deepEqual(
    [...heart].map((char) => char.codePointAt(0)?.toString(16)),
    ["2764", "fe0f"],
  );
  assert.equal(isHubEmote("wave"), true);
  assert.equal(isHubEmote("shrug"), false);
  assert.equal(isHubReaction("❤️"), true);
  assert.equal(isHubReaction("❤"), false);

  const emote = parseWorldEvent({
    type: "hub:emote",
    data: {
      pubkey: PUBKEY_A,
      name: "Alice",
      emote: "wave",
      seq: 3,
      at: 100,
      expiresAt: 102,
    },
  });
  assert.ok(emote && emote.type === "hub:emote");
  assert.deepEqual(emote.emote, {
    pubkey: PUBKEY_A,
    name: "Alice",
    emote: "wave",
    seq: 3,
    at: 100,
    expiresAt: 102,
  });

  const flatEmote = parseWorldEvent({
    type: "hub:emote",
    pubkey: PUBKEY_B,
    emote: "sit",
    seq: 4,
    at: 101,
    expiresAt: 103,
  });
  assert.ok(flatEmote && flatEmote.type === "hub:emote");
  assert.equal(flatEmote.emote.name, "Traveler bbbb");
  assert.equal(flatEmote.emote.emote, "sit");

  assert.equal(
    parseWorldEvent({
      type: "hub:emote",
      data: { pubkey: PUBKEY_A, emote: "shrug", seq: 1, at: 1, expiresAt: 2 },
    }),
    null,
  );
  assert.equal(
    parseWorldEvent({ type: "hub:emote", data: { emote: "wave" } }),
    null,
  );

  const react = parseWorldEvent({
    type: "hub:react",
    data: {
      pubkey: PUBKEY_A,
      name: "Alice",
      emoji: "❤️",
      seq: 5,
      at: 100,
      expiresAt: 102,
    },
  });
  assert.ok(react && react.type === "hub:react");
  assert.equal(react.react.emoji, "❤️");
  assert.equal(react.react.seq, 5);

  const flatReact = parseWorldEvent({
    type: "hub:react",
    pubkey: PUBKEY_B,
    emoji: "🔥",
  });
  assert.ok(flatReact && flatReact.type === "hub:react");
  assert.equal(flatReact.react.name, "Traveler bbbb");
  assert.equal(flatReact.react.expiresAt - flatReact.react.at, 2);

  assert.equal(
    parseWorldEvent({
      type: "hub:react",
      data: {
        pubkey: PUBKEY_A,
        emoji: "❤",
        seq: 1,
        at: 1,
        expiresAt: 2,
      },
    }),
    null,
  );
  assert.equal(
    parseWorldEvent({
      type: "hub:react",
      data: { pubkey: PUBKEY_A, emoji: "🎉", seq: 1, at: 1, expiresAt: 2 },
    }),
    null,
  );
});

test("hub:presence parses join/leave announcements with welcome and invite fields", () => {
  const joined = parseWorldEvent({
    type: "hub:presence",
    data: {
      action: "joined",
      pubkey: PUBKEY_B,
      name: "Bob",
      at: 200,
      welcome: true,
      viaInvite: "Alice",
      inviterPubkey: PUBKEY_A,
    },
  });
  assert.ok(joined && joined.type === "hub:presence");
  assert.deepEqual(joined.presence, {
    action: "joined",
    pubkey: PUBKEY_B,
    name: "Bob",
    at: 200,
    welcome: true,
    viaInvite: "Alice",
    inviterPubkey: PUBKEY_A,
  });

  const plain = parseWorldEvent({
    type: "hub:presence",
    data: {
      action: "joined",
      pubkey: PUBKEY_B,
      name: "Bob",
      at: 201,
      welcome: "yes",
      viaInvite: "",
      inviterPubkey: 42,
    },
  });
  assert.ok(plain && plain.type === "hub:presence");
  assert.deepEqual(plain.presence, {
    action: "joined",
    pubkey: PUBKEY_B,
    name: "Bob",
    at: 201,
  });

  const left = parseWorldEvent({
    type: "hub:presence",
    data: { action: "left", pubkey: PUBKEY_B, name: "Bob", at: 202 },
  });
  assert.ok(left && left.type === "hub:presence");
  assert.deepEqual(left.presence, {
    action: "left",
    pubkey: PUBKEY_B,
    name: "Bob",
    at: 202,
  });

  assert.equal(
    parseWorldEvent({
      type: "hub:presence",
      data: { action: "dance", pubkey: PUBKEY_B },
    }),
    null,
  );
  assert.equal(
    parseWorldEvent({
      type: "hub:presence",
      data: { action: "left", name: "Bob" },
    }),
    null,
  );
});

test("inviteOutcome reads nested and flat createInvite success and failure shapes", () => {
  const invite = {
    token: "abc.def",
    issuedAt: 10,
    expiresAt: 610,
    worldId: "commons",
    shardId: "main",
    inviter: PUBKEY_A,
  };
  const nested = inviteOutcome(
    parseCommandResult({
      ok: true,
      commandId: "cmd-1",
      invite,
      result: { ok: true, invite },
    }),
  );
  assert.equal(nested.ok, true);
  assert.deepEqual(nested.invite, invite);

  const flat = inviteOutcome(parseCommandResult({ ok: true, invite }));
  assert.equal(flat.ok, true);
  assert.equal(flat.invite?.token, "abc.def");

  const malformed = inviteOutcome(
    parseCommandResult({
      ok: true,
      result: { ok: true, invite: { worldId: "commons" } },
    }),
  );
  assert.equal(malformed.ok, false);
  assert.equal(malformed.reason, "invalid_invite_response");

  const limited = inviteOutcome(
    parseCommandResult({
      ok: false,
      error: "Invites are limited to one every 5000 ms.",
      code: "invite_rate_limited",
      reason: "invite_rate_limited",
    }),
  );
  assert.equal(limited.ok, false);
  assert.equal(limited.reason, "invite_rate_limited");

  const notJoined = inviteOutcome(
    parseCommandResult({
      ok: false,
      error: "Join the world before creating an invite.",
      code: "not_joined",
    }),
  );
  assert.equal(notJoined.ok, false);
  assert.equal(notJoined.reason, "not_joined");
});
