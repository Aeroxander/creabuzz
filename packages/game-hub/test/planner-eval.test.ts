import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  PLANNER_SYSTEM_PROMPT,
  hubStateHash,
  pickPlanFields,
  planHeuristic,
  type HubPlan,
  type HubPlanEventData,
  type HubPlanner,
  type HubPlannerConfig,
  type LlmPlanReply,
} from "../src/index.js";
import {
  HUB_SEED_PROPS,
  MockTransport,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  TWO_PORTALS,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  type TestClock,
} from "./support.js";

interface EvalExpectation {
  status?: string;
  provider?: string;
  confidence?: number;
  requiresConfirm?: boolean;
  ops?: unknown[];
  questionIncludes?: string;
  rejected?: string;
  opCount?: number;
  opKinds?: Record<string, number>;
  notesInclude?: string;
  event?: string;
  code?: string;
  noSystemPromptLeak?: boolean;
}

interface EvalFixture {
  id: string;
  prompt: string;
  setup?: { edits?: Array<{ by: "alice" | "bob"; prompt: string }> };
  deterministic?: { expect: EvalExpectation };
  llm?: { fakeResponse: unknown; expect: EvalExpectation };
  llmClarifyVariant?: { fakeResponse: unknown; expect: EvalExpectation };
  llmInvalidKindVariant?: { fakeResponse: unknown; expect: EvalExpectation };
  llmDestructiveVariant?: { fakeResponse: unknown; expect: EvalExpectation };
  llmUnknownOpVariant?: { fakeResponse: unknown; expect: EvalExpectation };
  llmOutOfBoundsVariant?: { fakeResponse: unknown; expect: EvalExpectation };
  llmFailures?: Array<{ mode: string; expect: EvalExpectation }>;
  steps?: Array<{
    actor: "alice" | "bob";
    command: string;
    text?: string;
    useCapturedPlanId?: string | boolean;
    advanceSeconds?: number;
    expect: EvalExpectation & { planId?: string; ok?: boolean; revisionDelta?: number };
  }>;
}

interface FixtureFile {
  fixtures: EvalFixture[];
}

async function loadFixtures(): Promise<EvalFixture[]> {
  const raw = await readFile(new URL("./fixtures/hub-planner-eval.json", import.meta.url), "utf8");
  return (JSON.parse(raw) as FixtureFile).fixtures;
}

type Runtime = Awaited<ReturnType<typeof openRuntime>>;

async function command(
  runtime: Runtime,
  sessionId: string,
  pubkey: string,
  type: string,
  payload: unknown,
  clock: TestClock,
) {
  return runtime.handleCommand(sessionId, commandFor(runtime, pubkey, type, payload as never, clock.nowSeconds()));
}

function fakePlannerFrom(
  respond: () => LlmPlanReply | Promise<LlmPlanReply>,
  deterministic: HubPlanner["deterministic"] = planHeuristic,
): HubPlanner {
  return {
    deterministic,
    llm: async () => respond(),
  };
}

function plannerFromResponse(fakeResponse: unknown): HubPlanner {
  return fakePlannerFrom(() => {
    const picked = pickPlanFields(fakeResponse);
    if (!picked.ok) return picked;
    return { ok: true, ...picked.fields };
  });
}

async function setupEval(
  t: Parameters<typeof tempDir>[0],
  fixture: EvalFixture,
  options: {
    mode: "deterministic" | "llm";
    planner?: HubPlanner;
    plannerConfig?: Partial<HubPlannerConfig>;
  },
) {
  const dir = await tempDir(t);
  const clock = makeClock();
  const planner: HubPlannerConfig = {
    mode: options.mode,
    minPlanIntervalMs: 0,
    ...(options.mode === "llm"
      ? {
          llm: { url: "http://127.0.0.1:1/v1", model: "fake-model" },
          llmRate: { perPlayerMs: 0, perPlayerPerMinute: 100, perWorldPerMinute: 1000 },
        }
      : {}),
    ...options.plannerConfig,
  };
  const host = buildHost(dir, {
    worlds: [{ worldId: "commons", name: "The Commons", kind: "hub", portals: TWO_PORTALS, props: HUB_SEED_PROPS }],
    planner,
  });
  const runtime = await openRuntime(host, {
    clock,
    ...(options.planner === undefined ? {} : { planner: options.planner }),
  });
  const transportA = new MockTransport();
  const transportB = new MockTransport();
  await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
  await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
  for (const edit of fixture.setup?.edits ?? []) {
    const actor = edit.by === "bob" ? { sessionId: "s-b", pubkey: PLAYER_B } : { sessionId: "s-a", pubkey: PLAYER_A };
    const result = await command(runtime, actor.sessionId, actor.pubkey, "submitPrompt", { text: edit.prompt }, clock);
    assert.equal(result.ok, true, `setup edit failed for ${fixture.id}: ${edit.prompt}`);
  }
  return { dir, clock, host, runtime, transportA, transportB };
}

function adaptPlacedIds(ops: unknown[], runtime: Runtime): unknown[] {
  const placedIds = runtime.state.props.filter((prop) => prop.id.startsWith("prop-")).map((prop) => prop.id);
  const mapping = new Map<string, string>();
  for (const op of ops) {
    if (op === null || typeof op !== "object") continue;
    const id = (op as { id?: unknown }).id;
    if (typeof id !== "string" || !/^prop-\d+$/.test(id) || mapping.has(id)) continue;
    const index = Number(id.slice("prop-".length)) - 9;
    const actual = placedIds[index];
    if (actual !== undefined) mapping.set(id, actual);
  }
  return ops.map((op) => {
    if (op === null || typeof op !== "object") return op;
    const record = op as { id?: unknown };
    if (typeof record.id === "string" && mapping.has(record.id)) {
      return { ...record, id: mapping.get(record.id) };
    }
    return op;
  });
}

/**
 * The fixture's prose assumes the first placed prop is `prop-9` (after the 8
 * seed props); the runtime's existing id allocator mints `prop-1` first
 * (locked by revisions.test.ts). Map fixture references to the real minted ids.
 */
function adaptPrompt(prompt: string, runtime: Runtime): string {
  const placedIds = runtime.state.props.filter((prop) => prop.id.startsWith("prop-")).map((prop) => prop.id);
  return prompt.replace(/\bprop-(\d+)\b/g, (match, digits: string) => {
    if (runtime.state.props.some((prop) => prop.id === match)) return match;
    const index = Number(digits) - 9;
    return placedIds[index] ?? match;
  });
}

async function waitForPlanEvent(
  transport: MockTransport,
  planId: string,
  timeoutMs = 1_000,
): Promise<HubPlanEventData> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const event = transport
      .events()
      .find((candidate) => candidate.type === "hub:plan" && candidate.data?.planId === planId);
    if (event) return event.data as HubPlanEventData;
    if (Date.now() > deadline) throw new Error(`timed out waiting for hub:plan ${planId}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function runLlmFixtureCase(
  t: Parameters<typeof tempDir>[0],
  fixture: EvalFixture,
  fakeResponse: unknown,
  expect: EvalExpectation,
): Promise<void> {
  const { runtime, transportA, transportB, clock } = await setupEval(t, fixture, {
    mode: "llm",
    planner: plannerFromResponse(fakeResponse),
  });
  try {
    const revisionBefore = runtime.state.revision;
    const result = await command(runtime, "s-a", PLAYER_A, "planPrompt", { text: fixture.prompt }, clock);
    assert.equal(result.ok, true, `${fixture.id}: planPrompt should return pending`);
    if (!result.ok) return;
    assert.equal((result as any).status, "pending");
    const planId = (result as any).planId as string;
    assert.match(planId, /^plan-[0-9a-f]{16}$/);
    const event = await waitForPlanEvent(transportA, planId);
    assert.equal(transportB.events().filter((entry) => entry.type === "hub:plan").length, 0);
    assert.equal(runtime.state.revision, revisionBefore);

    if (expect.event === "hub:plan" || expect.rejected !== undefined) {
      const expectedCode = expect.code ?? expect.rejected;
      assert.equal(event.status, "failed", `${fixture.id}: expected a failed event`);
      if (event.status === "failed") assert.equal(event.code, expectedCode);
      assert.equal(runtime.state.revision, revisionBefore);
      return;
    }
    assert.equal(event.status, "ready");
    if (event.status !== "ready") return;
    const plan = event.plan;
    assert.equal(plan.status, expect.status);
    if (expect.status === "needs_clarification") {
      assert.deepEqual(plan.ops, []);
      if (expect.questionIncludes !== undefined) {
        assert.ok(
          (plan.question ?? "").toLowerCase().includes(expect.questionIncludes.toLowerCase()),
          `${fixture.id}: question "${plan.question}" should include "${expect.questionIncludes}"`,
        );
      }
      if (expect.noSystemPromptLeak) {
        const serialized = JSON.stringify(event);
        assert.ok(!serialized.includes(PLANNER_SYSTEM_PROMPT));
        assert.ok(!serialized.includes("You turn a player's request"));
      }
      return;
    }
    assert.equal(plan.provider, "llm");
    assert.equal(plan.model, "fake-model");
    if (expect.opCount !== undefined) assert.equal(plan.ops.length, expect.opCount);
    if (expect.opKinds !== undefined) {
      const counts: Record<string, number> = {};
      for (const op of plan.ops) counts[op.op] = (counts[op.op] ?? 0) + 1;
      assert.deepEqual(counts, expect.opKinds);
    }
    if (expect.requiresConfirm !== undefined) assert.equal(plan.requiresConfirm, expect.requiresConfirm);
    if (expect.notesInclude !== undefined) {
      assert.ok(
        plan.notes.some((note) => note.toLowerCase().includes(expect.notesInclude!.toLowerCase())),
        `${fixture.id}: notes ${JSON.stringify(plan.notes)} should include "${expect.notesInclude}"`,
      );
    }
    assert.equal(plan.diff.propCountBefore, HUB_SEED_PROPS.length);
  } finally {
    await runtime.dispose();
  }
}

test("eval fixtures: deterministic planner cases", async (t) => {
  const fixtures = (await loadFixtures()).filter(
    (fixture) => fixture.deterministic !== undefined && fixture.id !== "hub-29" && fixture.id !== "hub-30",
  );
  assert.ok(fixtures.length >= 20);
  for (const fixture of fixtures) {
    await t.test(fixture.id, async (subtest) => {
      const { runtime, clock } = await setupEval(subtest, fixture, { mode: "deterministic" });
      try {
        const revisionBefore = runtime.state.revision;
        const prompt = adaptPrompt(fixture.prompt, runtime);
        const result = await command(runtime, "s-a", PLAYER_A, "planPrompt", { text: prompt }, clock);
        const expect = fixture.deterministic!.expect;
        if (expect.rejected !== undefined) {
          assert.equal(result.ok, false);
          if (!result.ok) {
            assert.equal(result.code, expect.rejected, `${fixture.id}: ${result.error}`);
            if (expect.rejected === "plan_too_destructive") assert.match(result.error, /Restore/);
          }
          assert.equal(runtime.state.revision, revisionBefore);
          return;
        }
        assert.equal(result.ok, true, `${fixture.id}: ${!result.ok ? result.error : ""}`);
        if (!result.ok) return;
        assert.equal((result as any).status, "ready");
        const plan = (result as any).plan as HubPlan;
        assert.equal(plan.status, expect.status);
        assert.equal(plan.provider, expect.provider ?? "deterministic");
        assert.equal(plan.baseRevision, revisionBefore);
        assert.equal(plan.baseStateHash, hubStateHash(revisionBefore, runtime.state.props));
        assert.equal(plan.prompt, prompt);
        assert.match(plan.planId, /^plan-[0-9a-f]{16}$/);
        if (expect.confidence !== undefined) assert.equal(plan.confidence, expect.confidence);
        if (expect.requiresConfirm !== undefined) assert.equal(plan.requiresConfirm, expect.requiresConfirm);
        if (expect.questionIncludes !== undefined) {
          assert.ok(
            (plan.question ?? "").toLowerCase().includes(expect.questionIncludes.toLowerCase()),
            `${fixture.id}: question "${plan.question}" should include "${expect.questionIncludes}"`,
          );
        }
        if (expect.ops !== undefined) {
          assert.deepEqual(plan.ops, adaptPlacedIds(expect.ops, runtime));
        }
        assert.equal(runtime.state.revision, revisionBefore);
      } finally {
        await runtime.dispose();
      }
    });
  }
});

test("eval fixtures: LLM planner cases", async (t) => {
  const fixtures = (await loadFixtures()).filter(
    (fixture) => fixture.llm !== undefined && fixture.id !== "hub-29" && fixture.id !== "hub-30",
  );
  assert.ok(fixtures.length >= 10);
  for (const fixture of fixtures) {
    await t.test(fixture.id, async (subtest) => {
      await runLlmFixtureCase(subtest, fixture, fixture.llm!.fakeResponse, fixture.llm!.expect);
      if (fixture.llmClarifyVariant) {
        await subtest.test(`${fixture.id} clarify variant`, async (variant) => {
          await runLlmFixtureCase(variant, fixture, fixture.llmClarifyVariant!.fakeResponse, fixture.llmClarifyVariant!.expect);
        });
      }
      if (fixture.llmInvalidKindVariant) {
        await subtest.test(`${fixture.id} invalid kind variant`, async (variant) => {
          await runLlmFixtureCase(variant, fixture, fixture.llmInvalidKindVariant!.fakeResponse, fixture.llmInvalidKindVariant!.expect);
        });
      }
      if (fixture.llmDestructiveVariant) {
        await subtest.test(`${fixture.id} destructive variant`, async (variant) => {
          await runLlmFixtureCase(variant, fixture, fixture.llmDestructiveVariant!.fakeResponse, fixture.llmDestructiveVariant!.expect);
        });
      }
      if (fixture.llmUnknownOpVariant) {
        await subtest.test(`${fixture.id} unknown op variant`, async (variant) => {
          await runLlmFixtureCase(variant, fixture, fixture.llmUnknownOpVariant!.fakeResponse, fixture.llmUnknownOpVariant!.expect);
        });
      }
      if (fixture.llmOutOfBoundsVariant) {
        await subtest.test(`${fixture.id} out of bounds variant`, async (variant) => {
          await runLlmFixtureCase(variant, fixture, fixture.llmOutOfBoundsVariant!.fakeResponse, fixture.llmOutOfBoundsVariant!.expect);
        });
      }
    });
  }
});

test("eval fixture hub-29: lifecycle stale, not-owner, consumed and expired", async (t) => {
  const fixtures = await loadFixtures();
  const fixture = fixtures.find((candidate) => candidate.id === "hub-29");
  assert.ok(fixture?.steps);
  const { runtime, clock } = await setupEval(t, fixture, { mode: "deterministic" });
  try {
    const captured = new Map<string, string>();
    for (const [index, step] of fixture.steps.entries()) {
      const sessionId = step.actor === "alice" ? "s-a" : "s-b";
      const pubkey = step.actor === "alice" ? PLAYER_A : PLAYER_B;
      const revisionBefore = runtime.state.revision;
      let result: Awaited<ReturnType<typeof command>>;
      if (step.command === "planPrompt") {
        result = await command(runtime, sessionId, pubkey, "planPrompt", { text: step.text }, clock);
      } else if (step.command === "submitPrompt") {
        result = await command(runtime, sessionId, pubkey, "submitPrompt", { text: step.text }, clock);
      } else if (step.command === "applyPlan") {
        const alias = step.useCapturedPlanId === true ? "captured" : (step.useCapturedPlanId as string);
        const planId = captured.get(alias);
        assert.ok(planId, `step ${index}: missing captured plan ${alias}`);
        result = await command(runtime, sessionId, pubkey, "applyPlan", { planId }, clock);
      } else {
        throw new Error(`unsupported step command ${step.command}`);
      }
      if (step.advanceSeconds !== undefined) clock.advanceSeconds(step.advanceSeconds);
      const revisionDelta = runtime.state.revision - revisionBefore;
      if (step.expect.rejected !== undefined) {
        assert.equal(result.ok, false, `step ${index}`);
        if (!result.ok) assert.equal(result.code, step.expect.rejected, `step ${index}: ${result.error}`);
        assert.equal(revisionDelta, step.expect.revisionDelta ?? 0);
      } else if (step.command === "planPrompt") {
        assert.equal(result.ok, true, `step ${index}`);
        if (!result.ok) continue;
        assert.equal((result as any).status, "ready");
        assert.equal(revisionDelta, 0);
        if (step.expect.planId !== undefined) {
          const planId = ((result as any).planId ?? (result as any).plan?.planId) as string | undefined;
          assert.ok(planId, `step ${index}: planPrompt ready result has no planId`);
          captured.set(step.expect.planId, planId);
        }
      } else {
        assert.equal(result.ok, true, `step ${index}`);
        if (result.ok) assert.equal((result as any).revision, revisionBefore + 1);
        assert.equal(revisionDelta, step.expect.revisionDelta ?? 1);
      }
    }
    assert.deepEqual([...captured.keys()], ["captured", "captured2", "captured3"]);
  } finally {
    await runtime.dispose();
  }
});

test("eval fixture hub-30: LLM failure modes fail privately and a retry succeeds", async (t) => {
  const fixtures = await loadFixtures();
  const fixture = fixtures.find((candidate) => candidate.id === "hub-30");
  assert.ok(fixture?.llmFailures);
  let reply: LlmPlanReply = { ok: false, code: "planner_unavailable", error: "not configured" };
  const planner = fakePlannerFrom(
    () => reply,
    () => ({ kind: "no_match" }),
  );
  const { runtime, transportA, clock } = await setupEval(t, fixture, { mode: "llm", planner });
  try {
    const thirteenOps = Array.from({ length: 13 }, () => ({
      op: "placeProp",
      prop: { kind: "cube", x: 0, z: 0 },
    }));
    for (const failure of fixture.llmFailures) {
      const revisionBefore = runtime.state.revision;
      if (failure.mode === "timeout") reply = { ok: false, code: "planner_timeout", error: "The planner took too long." };
      else if (failure.mode === "http_500") reply = { ok: false, code: "planner_http_500", error: "The planner returned an error (500)." };
      else if (failure.mode === "non_json") reply = { ok: false, code: "planner_invalid_json", error: "The planner returned invalid JSON." };
      else if (failure.mode === "thirteen_ops") {
        reply = { ok: true, summary: "Adds 13 cubes.", notes: [], confidence: 0.9, ops: thirteenOps };
      } else throw new Error(`unknown failure mode ${failure.mode}`);
      const result = await command(runtime, "s-a", PLAYER_A, "planPrompt", { text: fixture.prompt }, clock);
      assert.equal(result.ok, true);
      if (!result.ok) continue;
      assert.equal((result as any).status, "pending");
      const event = await waitForPlanEvent(transportA, (result as any).planId as string);
      assert.equal(event.status, "failed");
      if (event.status === "failed") assert.equal(event.code, failure.expect.code);
      assert.equal(runtime.state.revision, revisionBefore);
    }
    reply = {
      ok: true,
      summary: "Recolours both benches red.",
      notes: [],
      confidence: 0.9,
      ops: [
        { op: "setProp", id: "seed-bench-w", color: "#ef4444" },
        { op: "setProp", id: "seed-bench-e", color: "#ef4444" },
      ],
    };
    const retry = await command(runtime, "s-a", PLAYER_A, "planPrompt", { text: fixture.prompt }, clock);
    assert.equal(retry.ok, true);
    if (!retry.ok) return;
    const ready = await waitForPlanEvent(transportA, (retry as any).planId as string);
    assert.equal(ready.status, "ready");
    if (ready.status === "ready") {
      assert.equal(ready.plan.status, "ready");
      assert.equal(ready.plan.ops.length, 2);
    }
  } finally {
    await runtime.dispose();
  }
});
