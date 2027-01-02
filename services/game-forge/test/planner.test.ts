import assert from "node:assert/strict";
import { test } from "node:test";
import { compilePrompt, planPrompt } from "../src/planner.js";
import {
  ARCHETYPE_DEFAULT_NAMES,
  PROMPT_MAX_LENGTH,
  SPEC_CAPS,
  gameKeyOf,
  validateGameSpec,
} from "../src/spec.js";

test("same prompt compiles to the same spec and notes", () => {
  const prompt =
    "Make a fast tag game called Glow Chase with 4 players, 8 orbs, a 30 meter arena, speed 9, red and cyan, 2 minutes, 30 hz";
  const first = compilePrompt(prompt);
  const second = compilePrompt(`  ${prompt.replace(/ /g, "  ")}  `);
  assert.deepEqual(first, second);
  assert.equal(gameKeyOf(first.spec), gameKeyOf(second.spec));
});

test("the compiler recognises archetype, name and every parameter from a prompt", () => {
  const { spec, notes } = compilePrompt(
    'Make a fast tag game called "Glow Chase" with 4 players, 8 orbs, a 30 meter arena, speed 9, red and cyan, 2 minutes, 30 hz',
  );
  assert.equal(spec.archetype, "tag");
  assert.equal(spec.name, "Glow Chase");
  assert.equal(spec.arenaSize, 30);
  assert.equal(spec.objectCount, 8);
  assert.equal(spec.speed, 9);
  assert.equal(spec.maxPlayers, 4);
  assert.equal(spec.tickRate, 30);
  assert.equal(spec.duration, 120);
  assert.deepEqual(spec.colors.objects, ["#ef4444", "#22d3ee"]);
  assert.equal(validateGameSpec(spec).ok, true);
  assert.ok(
    notes.some((note) => note.includes('archetype: tag (matched "tag")')),
  );
  assert.ok(notes.some((note) => note.includes("duration: 120")));
});

test("collect prompts select the collect archetype and qualitative sizes", () => {
  const { spec } = compilePrompt(
    "collect 10 orbs in a small arena with 4 players",
  );
  assert.equal(spec.archetype, "collect");
  assert.equal(spec.arenaSize, 16);
  assert.equal(spec.objectCount, 10);
  assert.equal(spec.maxPlayers, 4);
  assert.equal(spec.name, ARCHETYPE_DEFAULT_NAMES.collect);
});

test("unrecognised prompts fall back to the default collect template", () => {
  const { spec, notes } = compilePrompt("zzzz qqqq wwww");
  assert.equal(spec.archetype, "collect");
  assert.equal(spec.arenaSize, SPEC_CAPS.arenaSize.default);
  assert.equal(spec.objectCount, SPEC_CAPS.objectCount.default);
  assert.equal(spec.speed, SPEC_CAPS.speed.default);
  assert.equal(spec.maxPlayers, SPEC_CAPS.maxPlayers.default);
  assert.equal(spec.tickRate, SPEC_CAPS.tickRate.default);
  assert.equal(spec.duration, SPEC_CAPS.duration.default);
  assert.equal(spec.goal, compilePrompt("orb").spec.goal);
  assert.ok(notes[0]?.includes("no game terms recognised"));
  assert.equal(validateGameSpec(spec).ok, true);
});

test("out-of-range prompt values are clamped to the spec caps", () => {
  const { spec, notes } = compilePrompt(
    "1000 players, 500 orbs, 999 meter arena, speed 99, 9999 seconds, 500 hz, 20 colours red blue green yellow purple pink orange cyan white black lime teal",
  );
  assert.equal(spec.maxPlayers, SPEC_CAPS.maxPlayers.max);
  assert.equal(spec.objectCount, SPEC_CAPS.objectCount.max);
  assert.equal(spec.arenaSize, SPEC_CAPS.arenaSize.max);
  assert.equal(spec.speed, SPEC_CAPS.speed.max);
  assert.equal(spec.duration, SPEC_CAPS.duration.max);
  assert.equal(spec.tickRate, SPEC_CAPS.tickRate.max);
  assert.equal(spec.colors.objects.length, SPEC_CAPS.colors.max);
  assert.equal(validateGameSpec(spec).ok, true);
  assert.ok(notes.some((note) => note.includes("clamped to 16")));
  assert.ok(notes.some((note) => note.includes("clamped to 48")));
  assert.ok(notes.some((note) => note.includes("colours clamped to 8")));
});

test("below-minimum prompt values are clamped up", () => {
  const { spec } = compilePrompt(
    "1 player, 0 orbs, 2 meter arena, speed 0.5, 5 seconds, 2 hz",
  );
  assert.equal(spec.maxPlayers, SPEC_CAPS.maxPlayers.min);
  assert.equal(spec.objectCount, SPEC_CAPS.objectCount.min);
  assert.equal(spec.arenaSize, SPEC_CAPS.arenaSize.min);
  assert.equal(spec.speed, SPEC_CAPS.speed.min);
  assert.equal(spec.duration, SPEC_CAPS.duration.min);
  assert.equal(spec.tickRate, SPEC_CAPS.tickRate.min);
  assert.equal(validateGameSpec(spec).ok, true);
});

test("explicit background, accent and hex colours are read from the prompt", () => {
  const { spec } = compilePrompt(
    "arena game with background #101020, accent #ff8800 and colours #00ff00, #0000ff",
  );
  assert.equal(spec.colors.background, "#101020");
  assert.equal(spec.colors.accent, "#ff8800");
  assert.deepEqual(spec.colors.objects, [
    "#101020",
    "#ff8800",
    "#00ff00",
    "#0000ff",
  ]);
  assert.equal(validateGameSpec(spec).ok, true);
});

test("a corpus of prompts always compiles to a valid spec", () => {
  const prompts = [
    "make a tag game",
    "hot potato in a tiny arena",
    "collect coins, 3 minutes, 6 players",
    "space battle with orbs",
    "pirate treasure hunt",
    "1000 players, 500 orbs, 999 meter arena",
    "a game",
    "   ",
    "🚀🔥 tag",
    'called "x"',
  ];
  for (const prompt of prompts) {
    const { spec } = compilePrompt(prompt);
    const validation = validateGameSpec(spec);
    assert.equal(
      validation.ok,
      true,
      `prompt ${JSON.stringify(prompt)} produced ${JSON.stringify(validation)}`,
    );
    assert.ok([...spec.name].length <= SPEC_CAPS.name.maxLength);
    assert.ok([...spec.goal].length <= SPEC_CAPS.goal.maxLength);
  }
});

test("control characters in a prompt name are stripped so the compiler always emits a valid spec", () => {
  const { spec } = compilePrompt('called "bad\u0001name\u0007" with 2 players');
  assert.equal(validateGameSpec(spec).ok, true);
  assert.equal(spec.name.includes("\u0001"), false);
  assert.equal(spec.name.includes("\u0007"), false);
});

test("validateGameSpec rejects out-of-range, missing and unknown fields with paths", () => {
  const base = compilePrompt("collect orbs").spec;
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ arenaSize: 1000 }, "arenaSize"],
    [{ arenaSize: 11 }, "arenaSize"],
    [{ arenaSize: 24.5 }, "arenaSize"],
    [{ objectCount: 0 }, "objectCount"],
    [{ speed: 99 }, "speed"],
    [{ maxPlayers: 1 }, "maxPlayers"],
    [{ maxPlayers: 17 }, "maxPlayers"],
    [{ tickRate: 5 }, "tickRate"],
    [{ duration: 10 }, "duration"],
    [{ name: "" }, "name"],
    [{ name: "x".repeat(SPEC_CAPS.name.maxLength + 1) }, "name"],
    [{ goal: "x".repeat(SPEC_CAPS.goal.maxLength + 1) }, "goal"],
    [{ archetype: "shooter" }, "archetype"],
    [{ version: 2 }, "version"],
    [{ extra: true }, "extra"],
    [{ colors: { ...base.colors, background: "red" } }, "colors.background"],
    [{ colors: { ...base.colors, accent: "#12345" } }, "colors.accent"],
    [{ colors: { ...base.colors, objects: [] } }, "colors.objects"],
    [
      { colors: { ...base.colors, objects: Array(9).fill("#ffffff") } },
      "colors.objects",
    ],
    [
      { colors: { ...base.colors, objects: ["#ffffff", "nope"] } },
      "colors.objects[1]",
    ],
    [{ colors: { ...base.colors, glow: "#ffffff" } }, "colors.glow"],
  ];
  for (const [override, path] of cases) {
    const validation = validateGameSpec({ ...base, ...override });
    assert.equal(validation.ok, false, `expected ${path} to be rejected`);
    if (!validation.ok) {
      assert.ok(
        validation.issues.some((issue) => issue.path === path),
        `expected an issue at ${path}, got ${JSON.stringify(validation.issues)}`,
      );
    }
  }
  assert.equal(validateGameSpec(null).ok, false);
  assert.equal(validateGameSpec([]).ok, false);
});

test("planPrompt without an LLM config is deterministic and labelled", async () => {
  const first = await planPrompt("make a tag game called Glow Chase");
  const second = await planPrompt("make a tag game called Glow Chase");
  assert.deepEqual(first, second);
  assert.equal(first.planner, "deterministic");
  assert.equal(first.spec.name, "Glow Chase");
  assert.ok(PROMPT_MAX_LENGTH >= 500);
});
