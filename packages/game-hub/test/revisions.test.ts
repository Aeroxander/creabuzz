import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HISTORY_LIMIT,
  MAX_HISTORY_IN_INTEREST,
  MAX_OPS_PER_EDIT,
  MAX_PROMPT_LENGTH,
  MAX_PROPS,
  hubStateHash,
  type HubProp,
  type HubRevisionEventData,
  type HubWorldDefinition,
} from "../src/index.js";
import {
  MockTransport,
  NOW,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  TWO_PORTALS,
  type TestClock,
} from "./support.js";

const SEED_PROPS: HubWorldDefinition["props"] = [
  { id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" },
];

type Runtime = Awaited<ReturnType<typeof openRuntime>>;

async function command(
  runtime: Runtime,
  sessionId: string,
  pubkey: string,
  type: string,
  payload: unknown,
  clock: TestClock,
  overrides: { commandId?: string } = {},
) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, pubkey, type, payload as never, clock.nowSeconds(), overrides),
  );
}

async function setup(t: Parameters<typeof tempDir>[0], world: Partial<HubWorldDefinition> = {}) {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "commons", name: "The Commons", kind: "hub", portals: TWO_PORTALS, ...world }],
  });
  const runtime = await openRuntime(host, { clock });
  const transportA = new MockTransport();
  const transportB = new MockTransport();
  await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
  await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
  return { dir, clock, host, runtime, transportA, transportB };
}

test("place bench at 4 -3 increments the revision and shows the prop to both clients", async (t) => {
  const { runtime, transportA, transportB, clock } = await setup(t);
  try {
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    const result = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 4 -3" }, clock);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const expectedOp = {
      op: "placeProp",
      prop: { kind: "bench", x: 4, z: -3, yaw: 0, scale: 1, color: "#8b5e3c" },
    };
    assert.deepEqual(result.result, { ok: true, revision: 1, ops: [expectedOp] });
    // The same fields are also flattened onto the response.
    assert.equal((result as any).revision, 1);
    assert.deepEqual((result as any).ops, [expectedOp]);

    const expectedProps: HubProp[] = [
      { id: "prop-1", kind: "bench", x: 4, z: -3, yaw: 0, scale: 1, color: "#8b5e3c" },
    ];
    for (const transport of [transportA, transportB]) {
      const interest = transport.latest("world:interest");
      assert.equal(interest.revision, 1);
      assert.deepEqual(interest.props, expectedProps);
      assert.equal(interest.history.length, 2);
      assert.deepEqual(interest.history[0], {
        revision: 0,
        at: NOW,
        authorPubkey: runtime.config.keypair.pubkey,
        authorName: "The Commons",
        opCount: 0,
      });
      assert.deepEqual(interest.history[1], {
        revision: 1,
        at: NOW,
        authorPubkey: PLAYER_A,
        authorName: "Ada",
        prompt: "place bench at 4 -3",
        opCount: 1,
      });
      assert.deepEqual(transport.events(), [
        {
          type: "hub:revision",
          data: {
            revision: 1,
            authorPubkey: PLAYER_A,
            authorName: "Ada",
            prompt: "place bench at 4 -3",
            opCount: 1,
          } satisfies HubRevisionEventData,
        },
      ]);
    }
    const entry = runtime.state.history[1]!;
    assert.equal(entry.stateHash, hubStateHash(1, expectedProps));
    assert.equal(entry.stateHash, hubStateHash(entry.revision, entry.props));
    assert.notEqual(entry.stateHash, hubStateHash(0, expectedProps));
    assert.notEqual(entry.stateHash, hubStateHash(1, []));
  } finally {
    await runtime.dispose();
  }
});

test("undo rolls back to current - 1 and both clients see the prop disappear", async (t) => {
  const { runtime, transportA, transportB, clock } = await setup(t);
  try {
    const early = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "undo" }, clock);
    assert.equal(early.ok, false);
    if (!early.ok) assert.equal(early.code, "nothing_to_undo");

    await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 4 -3" }, clock);
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    const undone = await command(runtime, "s-b", PLAYER_B, "submitPrompt", { text: "undo" }, clock);
    assert.equal(undone.ok, true);
    if (!undone.ok) return;
    assert.deepEqual(undone.result, { ok: true, revision: 2, rollbackOf: 0, ops: [] });
    assert.equal((undone as any).rollbackOf, 0);
    for (const transport of [transportA, transportB]) {
      const interest = transport.latest("world:interest");
      assert.equal(interest.revision, 2);
      assert.deepEqual(interest.props, []);
      assert.equal(interest.history.length, 3);
      assert.deepEqual(interest.history[2], {
        revision: 2,
        at: NOW,
        authorPubkey: PLAYER_B,
        authorName: "Ben",
        prompt: "undo",
        rollbackOf: 0,
        opCount: 0,
      });
      assert.deepEqual(transport.events(), [
        {
          type: "hub:revision",
          data: {
            revision: 2,
            authorPubkey: PLAYER_B,
            authorName: "Ben",
            prompt: "undo",
            rollbackOf: 0,
            opCount: 0,
          },
        },
      ]);
    }
    // Undo of a rollback restores the previous revision's props.
    const redo = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "undo" }, clock);
    assert.equal(redo.ok, true);
    if (redo.ok) assert.deepEqual(redo.result, { ok: true, revision: 3, rollbackOf: 1, ops: [] });
    assert.deepEqual(
      runtime.state.props.map((prop) => prop.id),
      ["prop-1"],
    );
  } finally {
    await runtime.dispose();
  }
});

test("move and remove prompts edit existing props; unknown ids are rejected", async (t) => {
  const { runtime, clock } = await setup(t, { props: SEED_PROPS });
  try {
    const placed = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place tree at -2.5 3.5 yaw -90 scale 1.5 color #AABBCC" }, clock);
    assert.equal(placed.ok, true);
    if (!placed.ok) return;
    // seed-bench is the seed prop; prop-1 is the first placed prop.
    assert.deepEqual(runtime.state.props, [
      { id: "seed-bench", kind: "bench", x: 2, z: 3, yaw: 90, scale: 1, color: "#8b5e3c" },
      { id: "prop-1", kind: "tree", x: -2.5, z: 3.5, yaw: 270, scale: 1.5, color: "#aabbcc" },
    ]);
    const moved = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "submitPrompt",
      { text: "move prop-1 to 1 2 yaw 45 scale 2 color #FF0000" },
      clock,
    );
    assert.equal(moved.ok, true);
    if (!moved.ok) return;
    assert.equal((moved as any).revision, 2);
    assert.deepEqual(runtime.state.props[1], {
      id: "prop-1",
      kind: "tree",
      x: 1,
      z: 2,
      yaw: 45,
      scale: 2,
      color: "#ff0000",
    });
    const removed = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "remove prop-1" }, clock);
    assert.equal(removed.ok, true);
    assert.deepEqual(runtime.state.props.map((prop) => prop.id), ["seed-bench"]);
    assert.equal(runtime.state.revision, 3);

    for (const text of ["remove prop-9", "move prop-9 to 1 1"]) {
      const missing = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text }, clock);
      assert.equal(missing.ok, false, text);
      if (!missing.ok) assert.equal(missing.code, "prop_not_found");
    }
    // Ids are never reused after removal: the next placed prop is prop-2.
    const next = await command(runtime, "s-a", PLAYER_A, "edit", { ops: [{ op: "placeProp", prop: { kind: "cube", x: 0, z: 0 } }] }, clock);
    assert.equal(next.ok, true);
    assert.equal(runtime.state.props[1]!.id, "prop-2");
  } finally {
    await runtime.dispose();
  }
});

test("prompt and edit failures return the documented codes without changing state", async (t) => {
  const { runtime, clock, transportA } = await setup(t);
  try {
    transportA.messages.length = 0;
    const unrecognized = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "build a castle" }, clock);
    assert.equal(unrecognized.ok, false);
    if (!unrecognized.ok) {
      assert.equal(unrecognized.code, "unrecognized_prompt");
      assert.equal((unrecognized as any).reason, "unrecognized_prompt");
      assert.match(unrecognized.error, /Supported prompts: place <kind> at <x> <z>/);
    }
    const empty = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "   " }, clock);
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.equal(empty.code, "prompt_empty");
    const tooLong = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: `place cube at 0 0 ${"x".repeat(MAX_PROMPT_LENGTH)}` }, clock);
    assert.equal(tooLong.ok, false);
    if (!tooLong.ok) assert.equal(tooLong.code, "prompt_too_long");
    const nonString = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: 42 }, clock);
    assert.equal(nonString.ok, false);
    if (!nonString.ok) assert.equal(nonString.code, "invalid_payload");

    const outOfBounds = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 30 0" }, clock);
    assert.equal(outOfBounds.ok, false);
    if (!outOfBounds.ok) assert.equal(outOfBounds.code, "out_of_bounds");
    const edge = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 23.5 0" }, clock);
    assert.equal(edge.ok, false);
    if (!edge.ok) assert.equal(edge.code, "out_of_bounds");
    const badScale = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 1 1 scale 4" }, clock);
    assert.equal(badScale.ok, false);
    if (!badScale.ok) assert.equal(badScale.code, "invalid_scale");
    const badYaw = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 1 1 yaw 400" }, clock);
    assert.equal(badYaw.ok, false);
    if (!badYaw.ok) assert.equal(badYaw.code, "invalid_yaw");
    const badColor = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 1 1 color red" }, clock);
    assert.equal(badColor.ok, false);
    if (!badColor.ok) assert.equal(badColor.code, "unrecognized_prompt");

    const failures: Array<[unknown, string]> = [
      [{}, "invalid_payload"],
      [{ ops: "nope" }, "invalid_payload"],
      [{ ops: [] }, "invalid_ops"],
      [{ ops: Array.from({ length: MAX_OPS_PER_EDIT + 1 }, () => ({ op: "removeProp", id: "prop-1" })) }, "invalid_ops"],
      [{ ops: [{ op: "teleport", id: "prop-1" }] }, "invalid_op"],
      [{ ops: [{ op: "placeProp", prop: { kind: "dragon", x: 0, z: 0 } }] }, "invalid_prop_kind"],
      [{ ops: [{ op: "placeProp", prop: { kind: "cube", x: "0", z: 0 } }] }, "invalid_position"],
      [{ ops: [{ op: "placeProp", prop: { kind: "cube", x: 0, z: 0, scale: 0.1 } }] }, "invalid_scale"],
      [{ ops: [{ op: "placeProp", prop: { kind: "cube", x: 0, z: 0, color: "#12345" } }] }, "invalid_color"],
      [{ ops: [{ op: "removeProp", id: "prop-9" }] }, "prop_not_found"],
      [{ ops: [{ op: "removeProp", id: "Bad ID" }] }, "invalid_prop_id"],
      [{ ops: [{ op: "setProp", id: "prop-1" }] }, "prop_not_found"],
    ];
    for (const [payload, code] of failures) {
      const result = await command(runtime, "s-a", PLAYER_A, "edit", payload, clock);
      assert.equal(result.ok, false, JSON.stringify(payload));
      if (!result.ok) assert.equal(result.code, code, JSON.stringify(payload));
    }
    assert.equal(runtime.state.revision, 0);
    assert.deepEqual(runtime.state.props, []);
    assert.equal(transportA.events().length, 0);
    assert.equal(transportA.count("world:interest"), 0);
  } finally {
    await runtime.dispose();
  }
});

test("edit applies up to eight ops atomically; an invalid op in a batch changes nothing", async (t) => {
  const { runtime, clock } = await setup(t);
  try {
    const batch = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "edit",
      {
        ops: [
          { op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } },
          { op: "placeProp", prop: { kind: "sphere", x: -1, z: -1, scale: 2, color: "#00FF00" } },
          { op: "setProp", id: "prop-1", x: 5, yaw: 10 },
          { op: "removeProp", id: "prop-2" },
        ],
      },
      clock,
    );
    assert.equal(batch.ok, true);
    if (!batch.ok) return;
    assert.equal((batch as any).revision, 1);
    assert.deepEqual(runtime.state.props, [
      { id: "prop-1", kind: "cube", x: 5, z: 1, yaw: 10, scale: 1, color: "#7f8fa6" },
    ]);
    assert.equal(runtime.state.history[1]!.prompt, undefined);
    assert.deepEqual(runtime.state.history[1]!.ops, [
      { op: "placeProp", prop: { kind: "cube", x: 1, z: 1, yaw: 0, scale: 1, color: "#7f8fa6" } },
      { op: "placeProp", prop: { kind: "sphere", x: -1, z: -1, yaw: 0, scale: 2, color: "#00ff00" } },
      { op: "setProp", id: "prop-1", x: 5, yaw: 10 },
      { op: "removeProp", id: "prop-2" },
    ]);

    // The second op is invalid, so the first placeProp must not be committed either.
    const atomic = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "edit",
      {
        ops: [
          { op: "placeProp", prop: { kind: "arch", x: 2, z: 2 } },
          { op: "setProp", id: "prop-99", x: 1 },
        ],
      },
      clock,
    );
    assert.equal(atomic.ok, false);
    if (!atomic.ok) assert.equal(atomic.code, "prop_not_found");
    assert.equal(runtime.state.revision, 1);
    assert.deepEqual(runtime.state.props.map((prop) => prop.id), ["prop-1"]);

    const emptySet = await command(runtime, "s-a", PLAYER_A, "edit", { ops: [{ op: "setProp", id: "prop-1" }] }, clock);
    assert.equal(emptySet.ok, false);
    if (!emptySet.ok) assert.equal(emptySet.code, "invalid_op");
    const extraField = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "edit",
      { ops: [{ op: "setProp", id: "prop-1", x: 1, kind: "tree" }] },
      clock,
    );
    assert.equal(extraField.ok, false);
    if (!extraField.ok) assert.equal(extraField.code, "invalid_op");
    assert.equal(runtime.state.revision, 1);
  } finally {
    await runtime.dispose();
  }
});

test("rollback command and prompt restore the target revision's props as a new revision", async (t) => {
  const { runtime, clock, transportA, transportB } = await setup(t, { props: SEED_PROPS });
  try {
    await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place bench at 4 -3" }, clock);
    await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "remove seed-bench" }, clock);
    assert.deepEqual(runtime.state.props.map((prop) => prop.id), ["prop-1"]);
    const rev2Hash = runtime.state.history[2]!.stateHash;
    const rev1Props = runtime.state.history[1]!.props;

    transportA.messages.length = 0;
    transportB.messages.length = 0;
    const restored = await command(runtime, "s-b", PLAYER_B, "rollback", { toRevision: 1 }, clock);
    assert.equal(restored.ok, true);
    if (!restored.ok) return;
    assert.deepEqual(restored.result, { ok: true, revision: 3, rollbackOf: 1, ops: [] });
    assert.equal((restored as any).revision, 3);
    assert.deepEqual(runtime.state.props, rev1Props);
    assert.deepEqual(runtime.state.history[3]!.props, rev1Props);
    assert.equal(runtime.state.history[3]!.rollbackOf, 1);
    assert.equal(runtime.state.history[3]!.ops.length, 0);
    assert.equal(runtime.state.history[3]!.prompt, undefined);
    assert.notEqual(runtime.state.history[3]!.stateHash, runtime.state.history[1]!.stateHash);
    assert.notEqual(runtime.state.history[3]!.stateHash, rev2Hash);
    assert.equal(runtime.state.history[3]!.stateHash, hubStateHash(3, rev1Props));
    for (const transport of [transportA, transportB]) {
      const interest = transport.latest("world:interest");
      assert.equal(interest.revision, 3);
      assert.deepEqual(interest.props, rev1Props);
      assert.deepEqual(transport.events(), [
        {
          type: "hub:revision",
          data: {
            revision: 3,
            authorPubkey: PLAYER_B,
            authorName: "Ben",
            rollbackOf: 1,
            opCount: 0,
          },
        },
      ]);
    }

    // Prompt form: rollback to 2 restores the props from revision 2 and records the prompt.
    const viaPrompt = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "ROLLBACK TO 2" }, clock);
    assert.equal(viaPrompt.ok, true);
    if (!viaPrompt.ok) return;
    assert.deepEqual(viaPrompt.result, { ok: true, revision: 4, rollbackOf: 2, ops: [] });
    assert.deepEqual(runtime.state.props.map((prop) => prop.id), ["prop-1"]);
    assert.equal(runtime.state.history[4]!.prompt, "ROLLBACK TO 2");

    const invalidTargets: Array<[unknown, string]> = [
      [{ toRevision: 4 }, "invalid_rollback"],
      [{ toRevision: 99 }, "invalid_rollback"],
      [{ toRevision: -1 }, "invalid_rollback"],
      [{ toRevision: 1.5 }, "invalid_payload"],
      [{ toRevision: "1" }, "invalid_payload"],
      [{}, "invalid_payload"],
    ];
    for (const [payload, code] of invalidTargets) {
      const result = await command(runtime, "s-a", PLAYER_A, "rollback", payload, clock);
      assert.equal(result.ok, false, JSON.stringify(payload));
      if (!result.ok) assert.equal(result.code, code, JSON.stringify(payload));
    }
    assert.equal(runtime.state.revision, 4);
  } finally {
    await runtime.dispose();
  }
});

test("revision numbers increase by one, are never reused and stateHash is deterministic", async (t) => {
  const { runtime, clock } = await setup(t);
  try {
    const first = await command(runtime, "s-a", PLAYER_A, "edit", { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] }, clock);
    assert.equal(first.ok, true);
    const second = await command(runtime, "s-a", PLAYER_A, "edit", { ops: [{ op: "placeProp", prop: { kind: "cube", x: 2, z: 2 } }] }, clock);
    assert.equal(second.ok, true);
    await command(runtime, "s-a", PLAYER_A, "rollback", { toRevision: 0 }, clock);
    const third = await command(runtime, "s-a", PLAYER_A, "edit", { ops: [{ op: "placeProp", prop: { kind: "cube", x: 3, z: 3 } }] }, clock);
    assert.equal(third.ok, true);
    assert.deepEqual(
      runtime.state.history.map((entry) => entry.revision),
      [0, 1, 2, 3, 4],
    );
    assert.equal(runtime.state.revision, 4);
    const hashA = hubStateHash(4, runtime.state.props);
    const hashB = hubStateHash(4, runtime.state.props.map((prop) => ({ ...prop })));
    assert.equal(hashA, hashB);
    assert.match(hashA, /^[0-9a-f]{64}$/);
    assert.equal(runtime.state.history[4]!.stateHash, hashA);
    assert.equal(runtime.state.history[0]!.stateHash, hubStateHash(0, []));
  } finally {
    await runtime.dispose();
  }
});

test("a repeated commandId is idempotent: it does not apply the edit or event twice", async (t) => {
  const { runtime, clock, transportA } = await setup(t);
  try {
    transportA.messages.length = 0;
    const payload = { text: "place bench at 4 -3" };
    const first = await command(runtime, "s-a", PLAYER_A, "submitPrompt", payload, clock, { commandId: "same-id" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.duplicate, undefined);
    const second = await command(runtime, "s-a", PLAYER_A, "submitPrompt", payload, clock, { commandId: "same-id" });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.duplicate, true);
    assert.deepEqual(second.result, first.result);
    assert.equal(runtime.state.revision, 1);
    assert.equal(runtime.propCount, 1);
    assert.equal(transportA.events().length, 1);
    // A failed command is not cached, so a corrected retry with the same id can succeed.
    const bad = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "nope" }, clock, { commandId: "retry-id" });
    assert.equal(bad.ok, false);
    const good = await command(runtime, "s-a", PLAYER_A, "submitPrompt", { text: "place cube at 1 1" }, clock, { commandId: "retry-id" });
    assert.equal(good.ok, true);
    assert.equal(runtime.state.revision, 2);
  } finally {
    await runtime.dispose();
  }
});

test("interest history is capped at 50 entries while the save keeps the last 100 revisions", async (t) => {
  const { runtime, clock, transportA } = await setup(t);
  try {
    const total = 105;
    for (let i = 0; i < total; i += 1) {
      const ops =
        i < 10
          ? [{ op: "placeProp", prop: { kind: "cube", x: i % 20, z: -((i * 3) % 20) } }]
          : [{ op: "setProp", id: "prop-1", x: i % 20, z: -((i * 3) % 20) }];
      const result = await command(runtime, "s-a", PLAYER_A, "edit", { ops }, clock);
      assert.equal(result.ok, true, `edit ${i}`);
    }
    assert.equal(runtime.state.revision, total);
    const interest = transportA.latest("world:interest");
    assert.equal(interest.revision, total);
    assert.equal(interest.history.length, MAX_HISTORY_IN_INTEREST);
    assert.equal(interest.history[0]!.revision, total - MAX_HISTORY_IN_INTEREST + 1);
    assert.equal(interest.history[interest.history.length - 1]!.revision, total);
    assert.equal(runtime.state.history.length, HISTORY_LIMIT);
    assert.equal(runtime.state.history[0]!.revision, total - HISTORY_LIMIT + 1);
    assert.equal(runtime.state.history[runtime.state.history.length - 1]!.revision, total);
    assert.equal(runtime.propCount, 10);
  } finally {
    await runtime.dispose();
  }
});

test("the prop ceiling is 64: 64 props are accepted and the 65th is refused", async (t) => {
  const { runtime, clock } = await setup(t);
  try {
    for (let batchIndex = 0; batchIndex < 8; batchIndex += 1) {
      const ops = Array.from({ length: 8 }, (_, opIndex) => ({
        op: "placeProp",
        prop: { kind: "cube", x: batchIndex, z: opIndex },
      }));
      const result = await command(runtime, "s-a", PLAYER_A, "edit", { ops }, clock);
      assert.equal(result.ok, true, `batch ${batchIndex}`);
    }
    assert.equal(runtime.propCount, MAX_PROPS);
    const overflow = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 0, z: 0 } }] },
      clock,
    );
    assert.equal(overflow.ok, false);
    if (!overflow.ok) assert.equal(overflow.code, "prop_limit_reached");
    assert.equal(runtime.propCount, MAX_PROPS);
    // Replacing an existing prop still works at the ceiling.
    const moved = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "submitPrompt",
      { text: "move prop-1 to 10 10" },
      clock,
    );
    assert.equal(moved.ok, true);
  } finally {
    await runtime.dispose();
  }
});
