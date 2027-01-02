import { SPEC_VERSION, type GameSpec, validateGameSpec } from "./spec.js";

/**
 * Optional LLM planner. It only runs when FORGE_LLM_URL and FORGE_LLM_MODEL are both configured; any error,
 * timeout or invalid output falls back to the deterministic compiler in planner.ts. The model returns a JSON
 * GameSpec that passes the same validator as `/build`; it never returns code.
 */

export const DEFAULT_LLM_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_CHARS = 64 * 1024;

export interface LlmConfig {
  /** OpenAI-compatible base URL (for example `http://127.0.0.1:1234/v1`) or a full `/chat/completions` URL. */
  url: string;
  model: string;
  key?: string;
  timeoutMs: number;
}

export type LlmPlanResult =
  | { ok: true; spec: GameSpec }
  | { ok: false; reason: string };

function nonEmpty(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

/** Read the optional planner settings from the environment. Unset URL or model keeps the planner deterministic. */
export function llmConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): LlmConfig | null {
  const url = nonEmpty(env.FORGE_LLM_URL);
  const model = nonEmpty(env.FORGE_LLM_MODEL);
  if (!url || !model) return null;
  const key = nonEmpty(env.FORGE_LLM_KEY) ?? undefined;
  const rawTimeout = Number(env.FORGE_LLM_TIMEOUT_MS ?? DEFAULT_LLM_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 50 && rawTimeout <= 120_000
      ? Math.round(rawTimeout)
      : DEFAULT_LLM_TIMEOUT_MS;
  return { url, model, ...(key ? { key } : {}), timeoutMs };
}

export function chatCompletionsUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/chat/completions")
    ? trimmed
    : `${trimmed}/chat/completions`;
}

export function plannerSystemPrompt(): string {
  return [
    "You turn a short game request into a strict JSON GameSpec for a 2D-arena multiplayer game template.",
    "Reply with one JSON object and nothing else (no markdown, no prose).",
    `Schema: {"version": ${SPEC_VERSION}, "archetype": "collect" | "tag", "name": string, "goal": string, "arenaSize": integer, "objectCount": integer, "speed": number, "colors": {"background": "#rrggbb", "accent": "#rrggbb", "objects": ["#rrggbb", ...]}, "maxPlayers": integer, "tickRate": integer, "duration": integer}.`,
    "Caps: name 1-48 chars, goal 1-120 chars, arenaSize 12-48 (square side in world units), objectCount 1-24, speed 2-12 units/s, colors.objects 1-8 colours, maxPlayers 2-16, tickRate 10-60, duration 30-300 seconds.",
    "Archetypes: collect (collect glowing orbs for points), tag (tag other players to pass the glow, plus orbs).",
    "Choose values inside the caps and write a short, friendly name and goal for the player. Never include code or extra fields.",
  ].join(" ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Keep only the GameSpec fields from model output so harmless extra keys do not fail validation. */
function pickSpecFields(parsed: unknown): Record<string, unknown> | null {
  const source =
    isRecord(parsed) && isRecord(parsed.spec) && !("archetype" in parsed)
      ? parsed.spec
      : parsed;
  if (!isRecord(source)) return null;
  const colors = isRecord(source.colors)
    ? {
        background: source.colors.background,
        accent: source.colors.accent,
        objects: source.colors.objects,
      }
    : source.colors;
  return {
    version: source.version === undefined ? SPEC_VERSION : source.version,
    archetype: source.archetype,
    name: source.name,
    goal: source.goal,
    arenaSize: source.arenaSize,
    objectCount: source.objectCount,
    speed: source.speed,
    colors,
    maxPlayers: source.maxPlayers,
    tickRate: source.tickRate,
    duration: source.duration,
  };
}

/** Parse the assistant message content as JSON, tolerating a fenced code block around the object. */
function parseContent(content: string): unknown {
  let text = content.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fence?.[1] !== undefined) text = fence[1].trim();
  return JSON.parse(text);
}

/** Ask the configured OpenAI-compatible endpoint for a GameSpec; returns a failure reason instead of throwing. */
export async function planWithLlm(
  config: LlmConfig,
  prompt: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmPlanResult> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (config.key) headers.Authorization = `Bearer ${config.key}`;
  let response: Response;
  try {
    response = await fetchImpl(chatCompletionsUrl(config.url), {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        messages: [
          { role: "system", content: plannerSystemPrompt() },
          { role: "user", content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    const name =
      error instanceof Error && error.name === "TimeoutError"
        ? "timeout"
        : "request_failed";
    return { ok: false, reason: name };
  }
  if (!response.ok) {
    return { ok: false, reason: `http_${response.status}` };
  }
  let body: unknown;
  try {
    const text = (await response.text()).slice(0, MAX_RESPONSE_CHARS);
    body = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid_response" };
  }
  if (
    !isRecord(body) ||
    !Array.isArray(body.choices) ||
    body.choices.length === 0
  ) {
    return { ok: false, reason: "invalid_response" };
  }
  const first = body.choices[0];
  const message = isRecord(first) ? first.message : undefined;
  const content = isRecord(message) ? message.content : undefined;
  if (typeof content !== "string") {
    return { ok: false, reason: "invalid_response" };
  }
  let parsed: unknown;
  try {
    parsed = parseContent(content);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  const picked = pickSpecFields(parsed);
  if (!picked) return { ok: false, reason: "invalid_spec" };
  const validation = validateGameSpec(picked);
  if (!validation.ok) {
    const firstIssue = validation.issues[0];
    return {
      ok: false,
      reason: `invalid_spec${firstIssue ? `:${firstIssue.path}` : ""}`,
    };
  }
  return { ok: true, spec: validation.spec };
}
