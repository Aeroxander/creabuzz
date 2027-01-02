import assert from "node:assert/strict";
import { test } from "node:test";
import { generateServerKeypair } from "@creaton/game-framework";
import {
  DEFAULT_HUB_FEATURES,
  resolveHostConfig,
  worldHostAdapter,
  type HubHostConfig,
  type HubPlannerConfig,
} from "../src/index.js";

function rawConfig(planner?: HubPlannerConfig): HubHostConfig {
  return {
    serverId: "hub-host",
    url: "http://127.0.0.1:4300",
    dataDir: "/tmp/hub-planner-config",
    keypair: generateServerKeypair(),
    ...(planner === undefined ? {} : { planner }),
  };
}

test("planner config defaults to deterministic with documented caps and rates", () => {
  const config = resolveHostConfig(rawConfig());
  assert.equal(DEFAULT_HUB_FEATURES.includes("prompt-plans"), true);
  assert.deepEqual(config.planner, {
    mode: "deterministic",
    maxOpsPerPlan: 12,
    maxRemovesPerPlan: 4,
    planTtlSeconds: 120,
    minConfidence: 0.55,
    minPlanIntervalMs: 500,
    llmRate: { perPlayerMs: 2000, perPlayerPerMinute: 6, perWorldPerMinute: 60 },
    protectedIds: [],
  });
  assert.equal(config.planner.llm, undefined);
});

test("planner mode llm requires url and model; the API key comes only from the environment", () => {
  assert.throws(() => resolveHostConfig(rawConfig({ mode: "llm" })), /planner\.llm\.url and planner\.llm\.model are required/);
  assert.throws(
    () => resolveHostConfig(rawConfig({ mode: "llm", llm: { url: "http://x/v1" } as never })),
    /planner\.llm\.model/,
  );
  assert.throws(
    () =>
      resolveHostConfig(
        rawConfig({ mode: "llm", llm: { url: "http://x/v1", model: "m", key: "leak" } as never }),
      ),
    /key must come from the environment/,
  );

  const configured = resolveHostConfig(
    rawConfig({ mode: "llm", llm: { url: "http://127.0.0.1:1234/v1", model: "local-model" } }),
    { HUB_PLANNER_LLM_KEY: "hub-key" },
  );
  assert.deepEqual(configured.planner.llm, {
    url: "http://127.0.0.1:1234/v1",
    model: "local-model",
    timeoutMs: 8000,
    key: "hub-key",
  });

  const forgeFallback = resolveHostConfig(rawConfig({ mode: "llm", llm: { url: "http://x/v1", model: "m" } }), {
    FORGE_LLM_KEY: "forge-key",
  });
  assert.equal(forgeFallback.planner.llm?.key, "forge-key");

  const precedence = resolveHostConfig(rawConfig({ mode: "llm", llm: { url: "http://x/v1", model: "m" } }), {
    HUB_PLANNER_LLM_KEY: "hub-key",
    FORGE_LLM_KEY: "forge-key",
  });
  assert.equal(precedence.planner.llm?.key, "hub-key");

  const noKey = resolveHostConfig(rawConfig({ mode: "llm", llm: { url: "http://x/v1", model: "m" } }));
  assert.equal(noKey.planner.llm?.key, undefined);
});

test("planner settings can come from the environment and the host adapter passes process.env", () => {
  const fromEnv = resolveHostConfig(rawConfig(), {
    HUB_PLANNER_MODE: "llm",
    HUB_PLANNER_LLM_URL: "http://127.0.0.1:9999/v1",
    HUB_PLANNER_LLM_MODEL: "env-model",
    HUB_PLANNER_LLM_TIMEOUT_MS: "2500",
    HUB_PLANNER_LLM_KEY: "env-key",
  });
  assert.equal(fromEnv.planner.mode, "llm");
  assert.deepEqual(fromEnv.planner.llm, {
    url: "http://127.0.0.1:9999/v1",
    model: "env-model",
    timeoutMs: 2500,
    key: "env-key",
  });

  const previousKey = process.env.HUB_PLANNER_LLM_KEY;
  const previousForge = process.env.FORGE_LLM_KEY;
  try {
    process.env.HUB_PLANNER_LLM_KEY = "adapter-key";
    delete process.env.FORGE_LLM_KEY;
    const resolved = worldHostAdapter.resolveHostConfig(
      rawConfig({ mode: "llm", llm: { url: "http://x/v1", model: "m" } }),
    );
    assert.equal(resolved.planner.llm?.key, "adapter-key");
  } finally {
    if (previousKey === undefined) delete process.env.HUB_PLANNER_LLM_KEY;
    else process.env.HUB_PLANNER_LLM_KEY = previousKey;
    if (previousForge === undefined) delete process.env.FORGE_LLM_KEY;
    else process.env.FORGE_LLM_KEY = previousForge;
  }
});

test("planner config rejects out-of-range caps, invalid modes, bad rates and invalid protected ids", () => {
  const cases: Array<[HubPlannerConfig, RegExp]> = [
    [{ mode: "auto" as never }, /planner\.mode/],
    [{ maxOpsPerPlan: 25 }, /planner\.maxOpsPerPlan/],
    [{ maxOpsPerPlan: 0 }, /planner\.maxOpsPerPlan/],
    [{ maxRemovesPerPlan: 9 }, /planner\.maxRemovesPerPlan/],
    [{ maxRemovesPerPlan: -1 }, /planner\.maxRemovesPerPlan/],
    [{ planTtlSeconds: 29 }, /planner\.planTtlSeconds/],
    [{ planTtlSeconds: 301 }, /planner\.planTtlSeconds/],
    [{ minConfidence: 1.5 }, /planner\.minConfidence/],
    [{ minPlanIntervalMs: -1 }, /planner\.minPlanIntervalMs/],
    [{ llmRate: { perPlayerMs: -1 } }, /planner\.llmRate\.perPlayerMs/],
    [{ llmRate: { perPlayerPerMinute: 0 } }, /planner\.llmRate\.perPlayerPerMinute/],
    [{ llmRate: { perWorldPerMinute: 0 } }, /planner\.llmRate\.perWorldPerMinute/],
    [{ protectedIds: ["Bad ID"] }, /planner\.protectedIds/],
    [{ protectedIds: "seed-statue" as never }, /planner\.protectedIds/],
    [{ llm: { url: "http://x/v1", model: "m", timeoutMs: 10 } }, /timeoutMs/],
    [{ llm: { url: "http://x/v1", model: "m", timeoutMs: 200000 } }, /timeoutMs/],
  ];
  for (const [planner, pattern] of cases) {
    assert.throws(() => resolveHostConfig(rawConfig(planner)), pattern, JSON.stringify(planner));
  }
  const off = resolveHostConfig(rawConfig({ mode: "off", protectedIds: ["seed-statue", "seed-statue"] }));
  assert.equal(off.planner.mode, "off");
  assert.deepEqual(off.planner.protectedIds, ["seed-statue"]);
  const tuned = resolveHostConfig(
    rawConfig({
      maxOpsPerPlan: 24,
      maxRemovesPerPlan: 8,
      planTtlSeconds: 30,
      minConfidence: 0,
      minPlanIntervalMs: 0,
      llmRate: { perPlayerMs: 0, perPlayerPerMinute: 1, perWorldPerMinute: 1 },
    }),
  );
  assert.equal(tuned.planner.maxOpsPerPlan, 24);
  assert.equal(tuned.planner.maxRemovesPerPlan, 8);
  assert.equal(tuned.planner.planTtlSeconds, 30);
  assert.equal(tuned.planner.minConfidence, 0);
  assert.deepEqual(tuned.planner.llmRate, { perPlayerMs: 0, perPlayerPerMinute: 1, perWorldPerMinute: 1 });
});
