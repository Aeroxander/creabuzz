import assert from "node:assert/strict";
import { test } from "node:test";
import { PROMPT_HELP, SUPPORTED_PROMPT_FORMS, parseHubPrompt } from "../src/index.js";

test("place parses kind and coordinates, with optional yaw, scale and color", () => {
  assert.deepEqual(parseHubPrompt("place bench at 4 -3"), {
    ok: true,
    action: "edit",
    ops: [{ op: "placeProp", prop: { kind: "bench", x: 4, z: -3 } }],
  });
  assert.deepEqual(parseHubPrompt("place tree at -2.5 3.25 yaw -90 scale 1.5 color #AABBCC"), {
    ok: true,
    action: "edit",
    ops: [{ op: "placeProp", prop: { kind: "tree", x: -2.5, z: 3.25, yaw: -90, scale: 1.5, color: "#aabbcc" } }],
  });
});

test("prompts are case-insensitive, whitespace-tolerant and accept modifiers in any order", () => {
  assert.deepEqual(parseHubPrompt("  PLACE   Bench   AT   4   -3   "), {
    ok: true,
    action: "edit",
    ops: [{ op: "placeProp", prop: { kind: "bench", x: 4, z: -3 } }],
  });
  assert.deepEqual(parseHubPrompt("place statue at 1 2 color #112233 scale 2.5 yaw 45"), {
    ok: true,
    action: "edit",
    ops: [{ op: "placeProp", prop: { kind: "statue", x: 1, z: 2, color: "#112233", scale: 2.5, yaw: 45 } }],
  });
});

test("move, remove, rollback and undo parse to their actions", () => {
  assert.deepEqual(parseHubPrompt("move prop-1 to 1 2"), {
    ok: true,
    action: "edit",
    ops: [{ op: "setProp", id: "prop-1", x: 1, z: 2 }],
  });
  assert.deepEqual(parseHubPrompt("MOVE prop-2 TO -4.5 6.5 YAW 90 SCALE 0.75 COLOR #00ff00"), {
    ok: true,
    action: "edit",
    ops: [{ op: "setProp", id: "prop-2", x: -4.5, z: 6.5, yaw: 90, scale: 0.75, color: "#00ff00" }],
  });
  assert.deepEqual(parseHubPrompt("remove prop-1"), {
    ok: true,
    action: "edit",
    ops: [{ op: "removeProp", id: "prop-1" }],
  });
  assert.deepEqual(parseHubPrompt("rollback to 0"), { ok: true, action: "rollback", toRevision: 0 });
  assert.deepEqual(parseHubPrompt("  ROLLBACK   TO   12  "), { ok: true, action: "rollback", toRevision: 12 });
  assert.deepEqual(parseHubPrompt("undo"), { ok: true, action: "undo" });
});

test("unrecognized prompts return unrecognized_prompt with the supported forms in the message", () => {
  const cases = [
    "",
    "   ",
    "hello world",
    "build a castle",
    "place bench at 4",
    "place bench at 4 x",
    "place bench at 4 -3 -2",
    "place dragon at 0 0",
    "place bench at 4 -3 yaw",
    "place bench at 4 -3 yaw north",
    "place bench at 4 -3 yaw 10 yaw 20",
    "place bench at 4 -3 scale 1e3",
    "place bench at 4 -3 color red",
    "place bench at 4 -3 color #12345",
    "place bench at 4 -3 kind tree",
    "move prop-1",
    "move prop-1 to 1",
    "move prop-1 at 1 2",
    "remove",
    "remove prop-1 prop-2",
    "rollback",
    "rollback to",
    "rollback to -1",
    "rollback to 1.5",
    "rollback 3",
    "undo now",
  ];
  for (const prompt of cases) {
    const parsed = parseHubPrompt(prompt);
    assert.equal(parsed.ok, false, `expected "${prompt}" to be unrecognized`);
    if (parsed.ok) continue;
    assert.equal(parsed.reason, "unrecognized_prompt");
    assert.match(parsed.message, /Unrecognized prompt/);
    for (const form of SUPPORTED_PROMPT_FORMS) {
      assert.ok(parsed.message.includes(form), `message for "${prompt}" should list ${form}`);
    }
    assert.ok(parsed.message.includes(PROMPT_HELP));
  }
});
