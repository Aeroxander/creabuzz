/**
 * The BYOK model connection for the Blender lab.
 *
 * This module is deliberately browser-only and never sends the key to a
 * Creaton server: a request goes straight from this page to the URL the user
 * entered. The key lives in this browser's localStorage only when the user
 * asks us to remember it.
 *
 * It speaks the OpenAI-compatible `POST …/chat/completions` shape because that
 * is the common denominator of the providers and local servers people already
 * run. A full endpoint may be pasted; a base URL is completed with the
 * conventional `/v1/chat/completions` path.
 */

export type LlmRole = "system" | "user" | "assistant";

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

export interface LlmSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
  rememberKey: boolean;
}

export const EMPTY_LLM_SETTINGS: LlmSettings = {
  baseUrl: "",
  model: "",
  apiKey: "",
  rememberKey: true,
};

export const LLM_STORAGE_KEY = "creaton.lab.blender.llm.v1";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export class LlmRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmRequestError";
  }
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Read the remembered connection. Corrupt or partial records fall back safely. */
export function loadLlmSettings(storage: StorageLike | null = browserStorage()): LlmSettings {
  if (!storage) return { ...EMPTY_LLM_SETTINGS };
  try {
    const raw = storage.getItem(LLM_STORAGE_KEY);
    if (!raw) return { ...EMPTY_LLM_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...EMPTY_LLM_SETTINGS };
    const record = parsed as Record<string, unknown>;
    return {
      baseUrl: asString(record.baseUrl),
      model: asString(record.model),
      apiKey: asString(record.apiKey),
      rememberKey: record.rememberKey !== false,
    };
  } catch {
    return { ...EMPTY_LLM_SETTINGS };
  }
}

/** Remember the URL/model (and optionally the key) on this device. */
export function saveLlmSettings(
  settings: LlmSettings,
  storage: StorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  const record: Record<string, unknown> = {
    baseUrl: settings.baseUrl.trim(),
    model: settings.model.trim(),
    rememberKey: settings.rememberKey,
  };
  if (settings.rememberKey && settings.apiKey.trim()) record.apiKey = settings.apiKey.trim();
  try {
    storage.setItem(LLM_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Storage can be full or disabled. The in-memory connection still works.
  }
}

export function clearLlmSettings(storage: StorageLike | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(LLM_STORAGE_KEY);
  } catch {
    // Nothing useful to do when storage is unavailable.
  }
}

/**
 * Turn what someone pasted into the URL we will call.
 *
 * - a full `…/chat/completions` URL is used as-is;
 * - `https://host` / `https://host/v1` becomes `…/v1/chat/completions`;
 * - `https://host/api/v1` becomes `…/api/v1/chat/completions`.
 */
export function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) throw new LlmRequestError("Enter the URL of an OpenAI-compatible model endpoint.");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new LlmRequestError("That model URL is not a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new LlmRequestError("Model URLs must start with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new LlmRequestError("Put the API key in the API key field, not in the URL.");
  }
  url.hash = "";
  const path = url.pathname.replace(/\/+$/, "");
  if (/\/chat\/completions$/.test(path)) {
    url.pathname = path;
  } else if (!path) {
    url.pathname = "/v1/chat/completions";
  } else {
    url.pathname = `${path}/chat/completions`;
  }
  return url.toString();
}

/** The first thing that prevents a request from being sent, or null. */
export function llmSettingsProblem(settings: LlmSettings): string | null {
  if (!settings.baseUrl.trim()) return "Add a model URL first.";
  try {
    chatCompletionsUrl(settings.baseUrl);
  } catch (error) {
    return error instanceof Error ? error.message : "Check the model URL.";
  }
  if (!settings.model.trim()) return "Add a model name first.";
  return null;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") {
        const record = part as Record<string, unknown>;
        if (record.type === "text" && typeof record.text === "string") return record.text;
      }
      return "";
    })
    .join("");
}

function providerDetail(status: number, statusText: string, body: string): string {
  let detail = body.trim();
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const error = record.error;
      if (error && typeof error === "object") {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === "string" && message.trim()) detail = message;
      } else if (typeof record.message === "string" && record.message.trim()) {
        detail = record.message;
      }
    }
  } catch {
    // Some gateways answer with plain text or HTML. Keep the start of it.
  }
  detail = detail.replace(/\s+/g, " ").trim().slice(0, 500);
  const label = `${status}${statusText ? ` ${statusText}` : ""}`;
  if (status === 401 || status === 403) {
    return `The model provider refused the API key (${label}). Check the key and that this model is available to it.${detail ? ` ${detail}` : ""}`;
  }
  if (status === 404) {
    return `The model endpoint or model name was not found (${label}). Check the URL and model name.${detail ? ` ${detail}` : ""}`;
  }
  if (status === 429) {
    return `The model provider is rate-limiting this key right now (${label}). Wait a moment and try again.${detail ? ` ${detail}` : ""}`;
  }
  return `The model provider returned ${label}.${detail ? ` ${detail}` : ""}`;
}

/**
 * One non-streaming chat completion. The caller owns cancellation; errors are
 * written for a person, never including the key or request body.
 */
export async function requestChatCompletion(
  settings: LlmSettings,
  messages: LlmMessage[],
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const problem = llmSettingsProblem(settings);
  if (problem) throw new LlmRequestError(problem);
  const endpoint = chatCompletionsUrl(settings.baseUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = settings.apiKey.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  const fetchImpl = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: settings.model.trim(), messages, stream: false }),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new LlmRequestError(
      `The browser could not reach the model at ${endpoint}. Check the URL, and check that the provider allows browser (CORS) requests. The API key was only sent to that URL.`,
    );
  }

  if (!response.ok) {
    let body = "";
    try {
      body = await response.text();
    } catch {
      // No body available; the status is still actionable.
    }
    throw new LlmRequestError(providerDetail(response.status, response.statusText, body));
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new LlmRequestError("The model endpoint answered, but not with JSON. Is it OpenAI-compatible?");
  }
  const choices = data && typeof data === "object" ? (data as Record<string, unknown>).choices : undefined;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new LlmRequestError("The model endpoint returned no choices. Is it an OpenAI-compatible chat completions endpoint?");
  }
  const first = choices[0];
  const message = first && typeof first === "object" ? (first as Record<string, unknown>).message : undefined;
  const text = message && typeof message === "object" ? contentText((message as Record<string, unknown>).content) : "";
  if (!text.trim()) {
    const finishReason = first && typeof first === "object" ? (first as Record<string, unknown>).finish_reason : undefined;
    throw new LlmRequestError(
      finishReason === "length"
        ? "The model ran out of output tokens before it answered. Try a shorter request or a different model."
        : "The model returned an empty reply. Try again or choose a different model.",
    );
  }
  return text;
}
