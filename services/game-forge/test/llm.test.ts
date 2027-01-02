import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import {
  chatCompletionsUrl,
  llmConfigFromEnv,
  plannerSystemPrompt,
  type LlmConfig,
} from "../src/llm.js";
import { compilePrompt } from "../src/planner.js";
import { validateGameSpec } from "../src/spec.js";
import { postJson, startTestForge, validSpec } from "./helpers.js";

interface ProviderRequest {
  url: string;
  headers: IncomingMessage["headers"];
  body: {
    model?: string;
    messages?: Array<{ role: string; content: string }>;
  };
}

interface ProviderResult {
  status: number;
  body: unknown;
  delayMs?: number;
}

interface FakeProvider {
  base: string;
  requests: ProviderRequest[];
  respond: (handler: (request: ProviderRequest) => ProviderResult) => void;
  close: () => Promise<void>;
}

async function startFakeProvider(): Promise<FakeProvider> {
  const requests: ProviderRequest[] = [];
  let handler: (request: ProviderRequest) => ProviderResult = () => ({
    status: 500,
    body: { error: "no handler" },
  });
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      let body: ProviderRequest["body"] = {};
      try {
        body = JSON.parse(raw) as ProviderRequest["body"];
      } catch {
        body = {};
      }
      const request: ProviderRequest = {
        url: req.url ?? "",
        headers: req.headers,
        body,
      };
      requests.push(request);
      const result = handler(request);
      const send = (): void => {
        res.writeHead(result.status, { "Content-Type": "application/json" });
        res.end(
          typeof result.body === "string"
            ? result.body
            : JSON.stringify(result.body),
        );
      };
      if (result.delayMs) setTimeout(send, result.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    respond: (next) => {
      handler = next;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function chatResponse(content: string): ProviderResult {
  return {
    status: 200,
    body: { choices: [{ message: { role: "assistant", content } }] },
  };
}

test("llmConfigFromEnv only enables the planner when URL and model are both set", () => {
  assert.equal(llmConfigFromEnv({}), null);
  assert.equal(llmConfigFromEnv({ FORGE_LLM_URL: "http://x/v1" }), null);
  assert.equal(llmConfigFromEnv({ FORGE_LLM_MODEL: "m" }), null);
  assert.deepEqual(
    llmConfigFromEnv({
      FORGE_LLM_URL: "http://x/v1",
      FORGE_LLM_MODEL: "m",
      FORGE_LLM_KEY: "k",
      FORGE_LLM_TIMEOUT_MS: "2500",
    }),
    { url: "http://x/v1", model: "m", key: "k", timeoutMs: 2500 },
  );
  assert.equal(
    chatCompletionsUrl("http://x/v1/"),
    "http://x/v1/chat/completions",
  );
  assert.equal(
    chatCompletionsUrl("http://x/v1/chat/completions"),
    "http://x/v1/chat/completions",
  );
  assert.ok(plannerSystemPrompt().includes("GameSpec"));
});

test("a configured LLM planner returns its validated spec and is called with the prompt", async () => {
  const provider = await startFakeProvider();
  const llmSpec = validSpec({
    name: "LLM Arena",
    archetype: "tag",
    arenaSize: 36,
  });
  provider.respond(() =>
    chatResponse(JSON.stringify({ ...llmSpec, extraField: "ignored" })),
  );
  const llm: LlmConfig = {
    url: `${provider.base}/v1`,
    model: "fake-model",
    key: "test-key",
    timeoutMs: 2_000,
  };
  const forge = await startTestForge({ llm });
  try {
    const prompt = "make a glowy chase game";
    const response = await postJson(forge.base, "/plan", { prompt });
    assert.equal(response.status, 200);
    assert.equal(response.json?.planner, "llm");
    assert.deepEqual(response.json?.spec, llmSpec);
    assert.equal(provider.requests.length, 1);
    const request = provider.requests[0];
    assert.ok(request);
    assert.equal(request.url, "/v1/chat/completions");
    assert.equal(request.body.model, "fake-model");
    assert.equal(request.headers.authorization, "Bearer test-key");
    assert.equal(request.body.messages?.[0]?.role, "system");
    assert.equal(request.body.messages?.[1]?.content, prompt);
    const validation = validateGameSpec(response.json?.spec);
    assert.equal(validation.ok, true);
  } finally {
    await forge.close();
    await provider.close();
  }
});

test("LLM output wrapped in a code fence is accepted", async () => {
  const provider = await startFakeProvider();
  const llmSpec = validSpec({ name: "Fenced Arena" });
  provider.respond(() =>
    chatResponse(`\`\`\`json\n${JSON.stringify(llmSpec)}\n\`\`\``),
  );
  const forge = await startTestForge({
    llm: { url: `${provider.base}/v1`, model: "fake", timeoutMs: 2_000 },
  });
  try {
    const response = await postJson(forge.base, "/plan", {
      prompt: "collect coins",
    });
    assert.equal(response.json?.planner, "llm");
    assert.deepEqual(response.json?.spec, llmSpec);
  } finally {
    await forge.close();
    await provider.close();
  }
});

test("invalid, out-of-range and failing LLM responses fall back to the deterministic compiler", async () => {
  const provider = await startFakeProvider();
  const forge = await startTestForge({
    llm: { url: `${provider.base}/v1`, model: "fake", timeoutMs: 2_000 },
  });
  const prompt = "collect 9 orbs in a small arena with 4 players";
  const expected = compilePrompt(prompt).spec;
  try {
    provider.respond(() => chatResponse("this is not json"));
    let response = await postJson(forge.base, "/plan", { prompt });
    assert.equal(response.status, 200);
    assert.equal(response.json?.planner, "deterministic");
    assert.deepEqual(response.json?.spec, expected);
    assert.ok(
      (response.json?.notes as string[])[0]?.includes(
        "LLM planner unavailable (invalid_json)",
      ),
    );

    provider.respond(() =>
      chatResponse(
        JSON.stringify({ ...expected, arenaSize: 999, maxPlayers: 500 }),
      ),
    );
    response = await postJson(forge.base, "/plan", { prompt });
    assert.equal(response.json?.planner, "deterministic");
    assert.deepEqual(response.json?.spec, expected);
    assert.ok((response.json?.notes as string[])[0]?.includes("invalid_spec"));

    provider.respond(() => ({ status: 500, body: { error: "boom" } }));
    response = await postJson(forge.base, "/plan", { prompt });
    assert.equal(response.json?.planner, "deterministic");
    assert.deepEqual(response.json?.spec, expected);
    assert.ok(
      (response.json?.notes as string[])[0]?.includes(
        "LLM planner unavailable (http_500)",
      ),
    );

    provider.respond(() => ({ status: 200, body: { choices: [] } }));
    response = await postJson(forge.base, "/plan", { prompt });
    assert.equal(response.json?.planner, "deterministic");
    assert.ok(
      (response.json?.notes as string[])[0]?.includes("invalid_response"),
    );
  } finally {
    await forge.close();
    await provider.close();
  }
});

test("a hanging LLM provider times out and falls back", async () => {
  const provider = await startFakeProvider();
  provider.respond(() => ({
    status: 200,
    body: { choices: [{ message: { content: "{}" } }] },
    delayMs: 1_500,
  }));
  const forge = await startTestForge({
    llm: { url: `${provider.base}/v1`, model: "slow", timeoutMs: 120 },
  });
  try {
    const prompt = "make a tag game";
    const started = Date.now();
    const response = await postJson(forge.base, "/plan", { prompt });
    const elapsed = Date.now() - started;
    assert.equal(response.status, 200);
    assert.equal(response.json?.planner, "deterministic");
    assert.deepEqual(response.json?.spec, compilePrompt(prompt).spec);
    assert.ok(
      (response.json?.notes as string[])[0]?.includes(
        "LLM planner unavailable (timeout)",
      ),
    );
    assert.ok(elapsed < 1_200, `fallback took too long: ${elapsed}ms`);
  } finally {
    await forge.close();
    await provider.close();
  }
});

test("without LLM env the planner never calls a provider", async () => {
  const provider = await startFakeProvider();
  const forge = await startTestForge();
  try {
    const response = await postJson(forge.base, "/plan", {
      prompt: "collect orbs",
    });
    assert.equal(response.json?.planner, "deterministic");
    assert.equal(provider.requests.length, 0);
  } finally {
    await forge.close();
    await provider.close();
  }
});
