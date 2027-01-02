/**
 * Pure game-forge client and helpers for the hub's Forge panel.
 *
 * The forge is a separate local HTTP service (`services/game-forge`): `GET /health`, `POST /plan { prompt }`,
 * `POST /build { spec }`. Its failures are `{ ok: false, error: <code string>, message, issues? }`, which is a
 * different shape from the hub's command results, so every response is normalised here to
 * `{ ok: false, code, message, issues? }`. Nothing in this module touches the DOM beyond storage interfaces.
 */

export const FORGE_DEFAULT_URL = "http://127.0.0.1:3140";
export const FORGE_PROMPT_MAX_LENGTH = 1000;
const SPEC_VERSION = 1;

/** Mirrors `SPEC_CAPS` in `services/game-forge/src/spec.ts`. */
export const SPEC_CAPS = {
  name: { minLength: 1, maxLength: 48 },
  goal: { minLength: 1, maxLength: 120 },
  arenaSize: { min: 12, max: 48, default: 24 },
  objectCount: { min: 1, max: 24, default: 12 },
  speed: { min: 2, max: 12, default: 6.5 },
  maxPlayers: { min: 2, max: 16, default: 8 },
  tickRate: { min: 10, max: 60, default: 20 },
  duration: { min: 30, max: 300, default: 90 },
  colors: { min: 1, max: 8 },
} as const;

const ARCHETYPES = ["collect", "tag"] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export type ForgePlanner = "deterministic" | "llm";

export const TICK_RATE_OPTIONS = [10, 20, 30, 60] as const;

export const EXAMPLE_PROMPTS = [
  "Fast tag game for 4 players",
  "Cozy orb hunt with 30 seconds",
  "Glow tag in red and cyan",
  "Arena sprint, 12 players",
] as const;

interface ForgeSpecColors {
  background: string;
  accent: string;
  objects: string[];
}

export interface ForgeSpec {
  version: 1;
  archetype: Archetype;
  name: string;
  goal: string;
  arenaSize: number;
  objectCount: number;
  speed: number;
  colors: ForgeSpecColors;
  maxPlayers: number;
  tickRate: number;
  duration: number;
}

export interface ForgeIssue {
  path: string;
  message: string;
}

export interface ForgeFailure {
  ok: false;
  code: string;
  message: string;
  issues?: ForgeIssue[];
}

export type ForgeHealthResult = { ok: true } | ForgeFailure;

interface ForgePlanSuccess {
  ok: true;
  spec: ForgeSpec;
  notes: string[];
  planner: ForgePlanner;
}

export type ForgePlanResult = ForgePlanSuccess | ForgeFailure;

interface ForgeBuildSuccess {
  ok: true;
  packageId: string;
  manifest: Record<string, unknown>;
  playUrl: string;
}

export type ForgeBuildResult = ForgeBuildSuccess | ForgeFailure;

export type ForgeFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const TOP_LEVEL_KEYS = new Set([
  "version",
  "archetype",
  "name",
  "goal",
  "arenaSize",
  "objectCount",
  "speed",
  "colors",
  "maxPlayers",
  "tickRate",
  "duration",
]);
const COLOR_KEYS = new Set(["background", "accent", "objects"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function normalizeText(
  value: unknown,
  path: string,
  limits: { minLength: number; maxLength: number },
  issues: ForgeIssue[],
): string | null {
  if (typeof value !== "string") {
    issues.push({ path, message: "must be a string" });
    return null;
  }
  const text = value.replace(/\s+/g, " ").trim();
  if (hasControlCharacters(value)) {
    issues.push({ path, message: "must not contain control characters" });
    return null;
  }
  const length = [...text].length;
  if (length < limits.minLength || length > limits.maxLength) {
    issues.push({
      path,
      message: `must be ${limits.minLength}–${limits.maxLength} characters`,
    });
    return null;
  }
  return text;
}

function integerField(
  value: unknown,
  path: string,
  limits: { min: number; max: number },
  issues: ForgeIssue[],
): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    issues.push({ path, message: "must be an integer" });
    return null;
  }
  if (value < limits.min || value > limits.max) {
    issues.push({
      path,
      message: `must be between ${limits.min} and ${limits.max}`,
    });
    return null;
  }
  return value;
}

function numberField(
  value: unknown,
  path: string,
  limits: { min: number; max: number },
  issues: ForgeIssue[],
): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    issues.push({ path, message: "must be a finite number" });
    return null;
  }
  if (value < limits.min || value > limits.max) {
    issues.push({
      path,
      message: `must be between ${limits.min} and ${limits.max}`,
    });
    return null;
  }
  return Math.round(value * 100) / 100;
}

function colorField(
  value: unknown,
  path: string,
  issues: ForgeIssue[],
): string | null {
  if (typeof value !== "string" || !HEX_COLOR.test(value)) {
    issues.push({ path, message: "must be a #rrggbb colour" });
    return null;
  }
  return value.toLowerCase();
}

export type ForgeSpecValidation =
  | { ok: true; spec: ForgeSpec }
  | { ok: false; issues: ForgeIssue[] };

/**
 * Client-side mirror of `validateGameSpec` in `services/game-forge/src/spec.ts`: same caps, same messages,
 * same normalisation, unknown fields rejected. Used for live spec-card validation before `/build` and to
 * validate the `/plan` response.
 */
export function validateForgeSpec(raw: unknown): ForgeSpecValidation {
  const issues: ForgeIssue[] = [];
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      issues: [{ path: "", message: "spec must be an object" }],
    };
  }
  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      issues.push({ path: key, message: "unknown field" });
    }
  }
  if (raw.version !== SPEC_VERSION) {
    issues.push({ path: "version", message: `must be ${SPEC_VERSION}` });
  }
  const archetype =
    typeof raw.archetype === "string" &&
    (ARCHETYPES as readonly string[]).includes(raw.archetype)
      ? (raw.archetype as Archetype)
      : null;
  if (archetype === null) {
    issues.push({
      path: "archetype",
      message: `must be one of: ${ARCHETYPES.join(", ")}`,
    });
  }
  const name = normalizeText(raw.name, "name", SPEC_CAPS.name, issues);
  const goal = normalizeText(raw.goal, "goal", SPEC_CAPS.goal, issues);
  const arenaSize = integerField(
    raw.arenaSize,
    "arenaSize",
    SPEC_CAPS.arenaSize,
    issues,
  );
  const objectCount = integerField(
    raw.objectCount,
    "objectCount",
    SPEC_CAPS.objectCount,
    issues,
  );
  const speed = numberField(raw.speed, "speed", SPEC_CAPS.speed, issues);
  const maxPlayers = integerField(
    raw.maxPlayers,
    "maxPlayers",
    SPEC_CAPS.maxPlayers,
    issues,
  );
  const tickRate = integerField(
    raw.tickRate,
    "tickRate",
    SPEC_CAPS.tickRate,
    issues,
  );
  const duration = integerField(
    raw.duration,
    "duration",
    SPEC_CAPS.duration,
    issues,
  );

  let colors: ForgeSpecColors | null = null;
  if (!isPlainRecord(raw.colors)) {
    issues.push({ path: "colors", message: "must be an object" });
  } else {
    for (const key of Object.keys(raw.colors)) {
      if (!COLOR_KEYS.has(key)) {
        issues.push({ path: `colors.${key}`, message: "unknown field" });
      }
    }
    const background = colorField(
      raw.colors.background,
      "colors.background",
      issues,
    );
    const accent = colorField(raw.colors.accent, "colors.accent", issues);
    let objects: string[] | null = null;
    if (!Array.isArray(raw.colors.objects)) {
      issues.push({ path: "colors.objects", message: "must be an array" });
    } else if (
      raw.colors.objects.length < SPEC_CAPS.colors.min ||
      raw.colors.objects.length > SPEC_CAPS.colors.max
    ) {
      issues.push({
        path: "colors.objects",
        message: `must hold ${SPEC_CAPS.colors.min}–${SPEC_CAPS.colors.max} colours`,
      });
    } else {
      objects = [];
      for (let index = 0; index < raw.colors.objects.length; index += 1) {
        const color = colorField(
          raw.colors.objects[index],
          `colors.objects[${index}]`,
          issues,
        );
        if (color !== null) objects.push(color);
      }
    }
    if (background !== null && accent !== null && objects !== null) {
      colors = { background, accent, objects };
    }
  }

  if (
    issues.length > 0 ||
    archetype === null ||
    name === null ||
    goal === null ||
    arenaSize === null ||
    objectCount === null ||
    speed === null ||
    maxPlayers === null ||
    tickRate === null ||
    duration === null ||
    colors === null
  ) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    spec: {
      version: SPEC_VERSION,
      archetype,
      name,
      goal,
      arenaSize,
      objectCount,
      speed,
      colors,
      maxPlayers,
      tickRate,
      duration,
    },
  };
}

/** Only absolute `http:`/`https:` links are playable; everything else (javascript:, data:, relative) is null. */
export function safePlayUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value.length === 0 || hasControlCharacters(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.toString();
}

/** Append the player's display name to a safe play URL, preserving an existing query string. */
export function playUrlWithName(
  raw: string,
  displayName: string,
): string | null {
  const safe = safePlayUrl(raw);
  if (safe === null) return null;
  const url = new URL(safe);
  const base = `${url.origin}${url.pathname}${url.search}`;
  const separator = url.search.length > 0 ? "&" : "?";
  return `${base}${separator}name=${encodeURIComponent(displayName)}`;
}

/** Forge base URL from `?forge=` or the default loopback address; trailing slashes are stripped. */
export function normalizeForgeBaseUrl(raw: string | null | undefined): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (value.length === 0) return FORGE_DEFAULT_URL;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
    ? value
    : `http://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return FORGE_DEFAULT_URL;
    }
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return FORGE_DEFAULT_URL;
  }
}

const FORGE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  network:
    "The game forge isn't running. Start it with pnpm --filter @creaton/game-forge start, then retry.",
  timeout: "The planner is taking too long. Try a simpler prompt, or retry.",
  cancelled: "Cancelled.",
  prompt_required: "Type a prompt first.",
  prompt_too_long: "Your prompt is too long — keep it under 1000 characters.",
  invalid_request: "The forge didn't understand that request. Try again.",
  invalid_json: "The forge didn't understand that request. Try again.",
  payload_too_large: "That request was too large for the forge.",
  spec_required: "The game spec is missing.",
  invalid_spec: "Some game settings need fixing.",
  bad_response: "The forge sent a response I couldn't read.",
  bad_play_url: "The forge returned a game link that isn't safe to open.",
  server_error:
    "The forge hit a problem on its side. Nothing was lost — try again.",
  unknown_error:
    "The forge hit an unexpected error. Nothing was lost — try again.",
};

export function forgeErrorMessage(code: string): string {
  return (
    FORGE_ERROR_MESSAGES[code] ??
    "The forge hit an unexpected error. Nothing was lost — try again."
  );
}

function parseForgeIssues(raw: unknown): ForgeIssue[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const issues: ForgeIssue[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path : "";
    const message =
      typeof item.message === "string" && item.message.trim().length > 0
        ? item.message.trim()
        : "is invalid";
    issues.push({ path, message });
  }
  return issues.length > 0 ? issues : undefined;
}

/** Map a forge failure response `{ ok:false, error, message, issues? }` to `{ ok:false, code, message, issues? }`. */
export function normalizeForgeError(
  status: number,
  body: unknown,
  fallbackMessage?: string,
): ForgeFailure {
  let code = "";
  let message = "";
  let issues: ForgeIssue[] | undefined;
  if (isPlainRecord(body)) {
    const rawError = typeof body.error === "string" ? body.error.trim() : "";
    const rawCode = typeof body.code === "string" ? body.code.trim() : "";
    code = rawError || rawCode;
    if (typeof body.message === "string") message = body.message.trim();
    issues = parseForgeIssues(body.issues);
  }
  if (code.length === 0) {
    code =
      status >= 500
        ? "server_error"
        : status > 0
          ? `http_${status}`
          : "unknown_error";
  }
  if (message.length === 0) {
    message = fallbackMessage ?? forgeErrorMessage(code);
  }
  return {
    ok: false,
    code,
    message,
    ...(issues ? { issues } : {}),
  };
}

export interface ForgeClientOptions {
  fetchImpl?: ForgeFetch;
  healthTimeoutMs?: number;
  planTimeoutMs?: number;
  buildTimeoutMs?: number;
}

type RawForgeResponse =
  | { ok: true; status: number; body: Record<string, unknown> }
  | ForgeFailure;

export class ForgeClient {
  readonly baseUrl: string;
  private readonly fetchImpl: ForgeFetch;
  private readonly healthTimeoutMs: number;
  private readonly planTimeoutMs: number;
  private readonly buildTimeoutMs: number;

  constructor(baseUrl: string, options: ForgeClientOptions = {}) {
    this.baseUrl = normalizeForgeBaseUrl(baseUrl);
    this.fetchImpl =
      options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    this.healthTimeoutMs = options.healthTimeoutMs ?? 2500;
    this.planTimeoutMs = options.planTimeoutMs ?? 12_000;
    this.buildTimeoutMs = options.buildTimeoutMs ?? 20_000;
  }

  async health(
    options: { signal?: AbortSignal } = {},
  ): Promise<ForgeHealthResult> {
    const result = await this.request(
      "GET",
      "/health",
      undefined,
      this.healthTimeoutMs,
      options.signal,
      "The game forge didn't answer in time.",
    );
    if (!result.ok) return result;
    if (result.body.ok !== true) {
      return {
        ok: false,
        code: "bad_response",
        message: forgeErrorMessage("bad_response"),
      };
    }
    return { ok: true };
  }

  async plan(
    prompt: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ForgePlanResult> {
    const result = await this.request(
      "POST",
      "/plan",
      { prompt },
      this.planTimeoutMs,
      options.signal,
      forgeErrorMessage("timeout"),
    );
    if (!result.ok) return result;
    const validation = validateForgeSpec(result.body.spec);
    if (!validation.ok) {
      return {
        ok: false,
        code: "invalid_spec",
        message: "The forge sent a game spec I couldn't use.",
        issues: validation.issues,
      };
    }
    const notes = Array.isArray(result.body.notes)
      ? result.body.notes.filter(
          (note): note is string => typeof note === "string",
        )
      : [];
    const planner: ForgePlanner =
      result.body.planner === "llm" ? "llm" : "deterministic";
    return { ok: true, spec: validation.spec, notes, planner };
  }

  async build(
    spec: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<ForgeBuildResult> {
    const result = await this.request(
      "POST",
      "/build",
      { spec },
      this.buildTimeoutMs,
      options.signal,
      "The forge couldn't build this game in time. Nothing was lost.",
    );
    if (!result.ok) return result;
    const packageId =
      typeof result.body.packageId === "string"
        ? result.body.packageId.trim()
        : "";
    if (packageId.length === 0) {
      return {
        ok: false,
        code: "bad_response",
        message: forgeErrorMessage("bad_response"),
      };
    }
    const playUrl = safePlayUrl(result.body.playUrl);
    if (playUrl === null) {
      return {
        ok: false,
        code: "bad_play_url",
        message: forgeErrorMessage("bad_play_url"),
      };
    }
    const manifest = isPlainRecord(result.body.manifest)
      ? result.body.manifest
      : {};
    return { ok: true, packageId, manifest, playUrl };
  }

  private async request(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    timeoutMs: number,
    signal: AbortSignal | undefined,
    timeoutMessage: string,
  ): Promise<RawForgeResponse> {
    const controller = new AbortController();
    let timedOut = false;
    let abortedByCaller = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => {
      abortedByCaller = true;
      controller.abort();
    };
    if (signal) {
      if (signal.aborted) {
        abortedByCaller = true;
        controller.abort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      const init: RequestInit = { method, headers, signal: controller.signal };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
      const text = await response.text();
      let parsed: unknown = null;
      if (text.trim().length > 0) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      if (!response.ok) {
        if (response.status === 413 && !isPlainRecord(parsed)) {
          return normalizeForgeError(response.status, {
            error: "payload_too_large",
          });
        }
        return normalizeForgeError(
          response.status,
          parsed,
          response.status >= 500
            ? forgeErrorMessage("server_error")
            : undefined,
        );
      }
      if (!isPlainRecord(parsed)) {
        return {
          ok: false,
          code: "bad_response",
          message: forgeErrorMessage("bad_response"),
        };
      }
      if (parsed.ok !== true) {
        return normalizeForgeError(
          response.status,
          parsed,
          forgeErrorMessage("bad_response"),
        );
      }
      return { ok: true, status: response.status, body: parsed };
    } catch {
      if (timedOut) {
        return { ok: false, code: "timeout", message: timeoutMessage };
      }
      if (abortedByCaller) {
        return {
          ok: false,
          code: "cancelled",
          message: forgeErrorMessage("cancelled"),
        };
      }
      return {
        ok: false,
        code: "network",
        message: forgeErrorMessage("network"),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

/* ---------- storage helpers ---------- */

export const FORGE_GAMES_KEY = "hubweb.forge.games";
export const FORGE_RECENT_KEY = "hubweb.forge.recent";
export const FORGE_SESSION_KEY = "hubweb.forge.session";
const MY_GAMES_MAX = 20;
const RECENT_PROMPTS_MAX = 5;

export interface KeptGame {
  packageId: string;
  name: string;
  archetype: Archetype;
  playUrl: string;
  spec: ForgeSpec;
  prompt: string;
  createdAt: number;
}

type ForgeSessionStep = "prompt" | "spec" | "built";

export interface ForgeSession {
  prompt: string;
  spec: ForgeSpec | null;
  packageId: string | null;
  playUrl: string | null;
  planner: ForgePlanner | null;
  notes: string[];
  step: ForgeSessionStep | null;
}

function readStorage(storage: StorageLike | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function writeStorage(
  storage: StorageLike | null,
  key: string,
  value: unknown,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or blocked storage: the panel keeps the in-memory list.
  }
}

function parseKeptGame(raw: unknown): KeptGame | null {
  if (!isPlainRecord(raw)) return null;
  const packageId =
    typeof raw.packageId === "string" ? raw.packageId.trim() : "";
  if (packageId.length === 0) return null;
  const playUrl = safePlayUrl(raw.playUrl);
  if (playUrl === null) return null;
  const validation = validateForgeSpec(raw.spec);
  if (!validation.ok) return null;
  const spec = validation.spec;
  const prompt = typeof raw.prompt === "string" ? raw.prompt : "";
  const createdAt =
    typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : 0;
  return {
    packageId,
    name: spec.name,
    archetype: spec.archetype,
    playUrl,
    spec,
    prompt,
    createdAt,
  };
}

export function loadMyGames(storage: StorageLike | null): KeptGame[] {
  const raw = readStorage(storage, FORGE_GAMES_KEY);
  if (!Array.isArray(raw)) return [];
  const games: KeptGame[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const game = parseKeptGame(item);
    if (!game || seen.has(game.packageId)) continue;
    seen.add(game.packageId);
    games.push(game);
    if (games.length >= MY_GAMES_MAX) break;
  }
  return games;
}

function saveMyGames(
  storage: StorageLike | null,
  games: KeptGame[],
): KeptGame[] {
  const capped = games.slice(0, MY_GAMES_MAX);
  writeStorage(storage, FORGE_GAMES_KEY, capped);
  return capped;
}

/** Add a game to the front of "My games", replacing any earlier entry with the same packageId. */
export function keepGame(
  storage: StorageLike | null,
  game: KeptGame,
): KeptGame[] {
  const existing = loadMyGames(storage).filter(
    (entry) => entry.packageId !== game.packageId,
  );
  return saveMyGames(storage, [game, ...existing]);
}

export function removeKeptGame(
  storage: StorageLike | null,
  packageId: string,
): KeptGame[] {
  const remaining = loadMyGames(storage).filter(
    (entry) => entry.packageId !== packageId,
  );
  return saveMyGames(storage, remaining);
}

export function loadRecentPrompts(storage: StorageLike | null): string[] {
  const raw = readStorage(storage, FORGE_RECENT_KEY);
  if (!Array.isArray(raw)) return [];
  const prompts: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    if (text.length === 0 || prompts.includes(text)) continue;
    prompts.push(text);
    if (prompts.length >= RECENT_PROMPTS_MAX) break;
  }
  return prompts;
}

export function addRecentPrompt(
  storage: StorageLike | null,
  prompt: string,
): string[] {
  const text = prompt.trim();
  if (text.length === 0) return loadRecentPrompts(storage);
  const existing = loadRecentPrompts(storage).filter((entry) => entry !== text);
  const next = [text, ...existing].slice(0, RECENT_PROMPTS_MAX);
  writeStorage(storage, FORGE_RECENT_KEY, next);
  return next;
}

export function loadForgeSession(
  storage: StorageLike | null,
): ForgeSession | null {
  const raw = readStorage(storage, FORGE_SESSION_KEY);
  if (!isPlainRecord(raw)) return null;
  const prompt = typeof raw.prompt === "string" ? raw.prompt : "";
  const validation = validateForgeSpec(raw.spec);
  const spec = validation.ok ? validation.spec : null;
  const packageId =
    typeof raw.packageId === "string" && raw.packageId.trim().length > 0
      ? raw.packageId.trim()
      : null;
  const playUrl = safePlayUrl(raw.playUrl);
  const planner: ForgePlanner | null =
    raw.planner === "llm" || raw.planner === "deterministic"
      ? raw.planner
      : null;
  const notes = Array.isArray(raw.notes)
    ? raw.notes.filter((note): note is string => typeof note === "string")
    : [];
  const step: ForgeSessionStep | null =
    raw.step === "prompt" || raw.step === "spec" || raw.step === "built"
      ? raw.step
      : null;
  return {
    prompt,
    spec,
    packageId: packageId !== null && playUrl !== null ? packageId : null,
    playUrl: packageId !== null && playUrl !== null ? playUrl : null,
    planner,
    notes,
    step,
  };
}

export function saveForgeSession(
  storage: StorageLike | null,
  session: ForgeSession,
): void {
  writeStorage(storage, FORGE_SESSION_KEY, session);
}

export function clearForgeSession(storage: StorageLike | null): void {
  if (!storage) return;
  try {
    storage.removeItem(FORGE_SESSION_KEY);
  } catch {
    // Ignore blocked storage.
  }
}
