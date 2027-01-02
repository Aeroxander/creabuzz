import { createHash } from "node:crypto";

/**
 * The typed contract between a prompt, the deterministic/LLM planner and the trusted template.
 *
 * A GameSpec is plain data: it selects an archetype and bounded parameters for the generic forge room and
 * client. Nothing in a spec is executable code, so a prompt can never introduce server or client logic.
 */

export const SPEC_VERSION = 1;
export const PROMPT_MAX_LENGTH = 1000;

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

export const ARCHETYPES = ["collect", "tag"] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export const ARCHETYPE_DEFAULT_NAMES: Readonly<Record<Archetype, string>> = {
  collect: "Orb Rush",
  tag: "Glow Tag",
};

export const ARCHETYPE_DEFAULT_GOALS: Readonly<Record<Archetype, string>> = {
  collect:
    "Collect the glowing orbs and finish with the highest score before time runs out.",
  tag: "Tag other players to pass the glow and finish with the most points before time runs out.",
};

export interface GameSpecColors {
  /** Arena background, `#rrggbb`. */
  background: string;
  /** Edge ring and UI highlight, `#rrggbb`. */
  accent: string;
  /** Player and object palette, 1–8 `#rrggbb` values. */
  objects: string[];
}

export interface GameSpec {
  version: typeof SPEC_VERSION;
  archetype: Archetype;
  name: string;
  goal: string;
  /** Full side length of the square arena in world units. */
  arenaSize: number;
  /** Orbs in play at once (collectibles in both archetypes). */
  objectCount: number;
  /** Player movement speed in world units per second. */
  speed: number;
  colors: GameSpecColors;
  maxPlayers: number;
  tickRate: number;
  /** Round length in seconds. */
  duration: number;
}

export interface SpecIssue {
  path: string;
  message: string;
}

export type SpecValidation =
  | { ok: true; spec: GameSpec }
  | { ok: false; issues: SpecIssue[] };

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

/** RFC 8785-style canonical JSON: sorted object keys, no whitespace, deterministic number formatting. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries = keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(",")}}`;
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Stable short key for a spec: identifies the game room and names the generated schema classes. */
export function gameKeyOf(spec: GameSpec): string {
  return sha256Hex(canonicalJson(spec)).slice(0, 32);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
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
  issues: SpecIssue[],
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
  issues: SpecIssue[],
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
  issues: SpecIssue[],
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
  issues: SpecIssue[],
): string | null {
  if (typeof value !== "string" || !HEX_COLOR.test(value)) {
    issues.push({ path, message: "must be a #rrggbb colour" });
    return null;
  }
  return value.toLowerCase();
}

/** Validate and normalize untrusted input into a GameSpec. Unknown fields are rejected, not ignored. */
export function validateGameSpec(raw: unknown): SpecValidation {
  const issues: SpecIssue[] = [];
  if (!isPlainObject(raw)) {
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

  let colors: GameSpecColors | null = null;
  if (!isPlainObject(raw.colors)) {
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
