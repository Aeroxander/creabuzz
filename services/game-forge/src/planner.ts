import { type LlmConfig, planWithLlm } from "./llm.js";
import {
  ARCHETYPE_DEFAULT_GOALS,
  ARCHETYPE_DEFAULT_NAMES,
  SPEC_CAPS,
  SPEC_VERSION,
  type Archetype,
  type GameSpec,
  type GameSpecColors,
  sha256Hex,
} from "./spec.js";

/**
 * Deterministic prompt → GameSpec compiler, plus the optional LLM path.
 *
 * The compiler only reads keywords, numbers and colours out of the prompt and clamps every value into
 * SPEC_CAPS, so it always produces a valid spec and never emits code. The same prompt always compiles to the
 * same spec. Unrecognised prompts get the default collect template.
 */

const COLOR_WORDS: Readonly<Record<string, string>> = {
  red: "#ef4444",
  crimson: "#dc2626",
  orange: "#fb923c",
  amber: "#f59e0b",
  yellow: "#facc15",
  gold: "#f59e0b",
  lime: "#84cc16",
  green: "#22c55e",
  emerald: "#10b981",
  teal: "#14b8a6",
  cyan: "#22d3ee",
  aqua: "#22d3ee",
  sky: "#38bdf8",
  blue: "#3b82f6",
  indigo: "#6366f1",
  violet: "#8b5cf6",
  purple: "#a855f7",
  magenta: "#e879f9",
  pink: "#f472b6",
  rose: "#fb7185",
  white: "#f8fafc",
  silver: "#cbd5e1",
  black: "#0f172a",
};

const COLOR_WORD_SOURCE = Object.keys(COLOR_WORDS).join("|");

const DEFAULT_PALETTES: readonly (readonly string[])[] = [
  [
    "#5eead4",
    "#f472b6",
    "#facc15",
    "#93c5fd",
    "#fb923c",
    "#a78bfa",
    "#4ade80",
    "#f87171",
  ],
  [
    "#38bdf8",
    "#f97316",
    "#a3e635",
    "#e879f9",
    "#facc15",
    "#2dd4bf",
    "#fb7185",
    "#818cf8",
  ],
  [
    "#fde047",
    "#34d399",
    "#60a5fa",
    "#f472b6",
    "#fb923c",
    "#c084fc",
    "#4ade80",
    "#f87171",
  ],
];

const DEFAULT_BACKGROUNDS = [
  "#0a1424",
  "#120a24",
  "#0a1f1a",
  "#1a0f0a",
  "#101018",
  "#0b1220",
] as const;

const DEFAULT_ACCENTS = [
  "#38bdf8",
  "#a78bfa",
  "#34d399",
  "#f472b6",
  "#f59e0b",
  "#22d3ee",
] as const;

const TAG_KEYWORDS =
  /\b(tag|tags|tagging|chase|chaser|hot potato|infected|infection|freeze tag|pass the glow)\b/g;
const COLLECT_KEYWORDS =
  /\b(collect|collecting|collector|orbs?|coins?|gems?|crystals?|stars?|pickups?|treasure|gather|berries|apples?|fruits?)\b/g;

const OBJECT_NOUN =
  /\b(\d+)\s*[- ]?\s*(orbs?|coins?|gems?|crystals?|stars?|objects?|pickups?|treasures?|berries|apples?|fruits?|targets?)\b/;

const NAME_STOPWORDS = new Set([
  "make",
  "create",
  "build",
  "design",
  "generate",
  "a",
  "an",
  "the",
  "game",
  "games",
  "where",
  "players",
  "player",
  "people",
  "with",
  "and",
  "or",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "that",
  "can",
  "you",
  "your",
  "i",
  "want",
  "about",
  "it",
  "is",
  "are",
  "be",
  "this",
  "new",
  "fun",
  "simple",
  "small",
  "big",
  "fast",
  "slow",
  "level",
  "world",
  "arena",
  "map",
  "field",
  "multiplayer",
  "who",
  "which",
  "using",
  "from",
  "into",
  "up",
  "out",
  "some",
  "lots",
  "many",
  "few",
  "very",
  "super",
  "just",
  "like",
  "called",
  "named",
  "titled",
  "please",
  "let",
  "us",
  "we",
  "our",
  "me",
  "my",
  "their",
  "they",
  "them",
  "has",
  "have",
  "should",
  "collect",
  "collecting",
  "gather",
  "tag",
  "chase",
  "chaser",
  "speed",
  "meter",
  "meters",
  "metre",
  "metres",
  "unit",
  "units",
  "second",
  "seconds",
  "minute",
  "minutes",
  "hour",
  "hours",
  "hz",
  "tick",
  "ticks",
  "rate",
  "orb",
  "orbs",
  "coin",
  "coins",
  "gem",
  "gems",
  "star",
  "stars",
  "crystal",
  "crystals",
  "pickup",
  "pickups",
]);

interface NumberMatch {
  value: number;
  source: string;
}

function normalizePrompt(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim();
}

function hashNumber(text: string): number {
  return Number.parseInt(sha256Hex(text).slice(0, 8), 16);
}

function firstNumberMatch(
  prompt: string,
  patterns: readonly RegExp[],
): NumberMatch | null {
  for (const pattern of patterns) {
    const match = pattern.exec(prompt);
    if (!match?.[1]) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value)) return { value, source: match[0].trim() };
  }
  return null;
}

function clampValue(
  value: number,
  min: number,
  max: number,
  label: string,
  notes: string[],
  source: string,
  integer: boolean,
): number {
  const rounded = integer ? Math.round(value) : Math.round(value * 100) / 100;
  if (rounded < min) {
    notes.push(`${label}: ${rounded} clamped to ${min} (from "${source}")`);
    return min;
  }
  if (rounded > max) {
    notes.push(`${label}: ${rounded} clamped to ${max} (from "${source}")`);
    return max;
  }
  notes.push(`${label}: ${rounded} (from "${source}")`);
  return rounded;
}

function pickArchetype(prompt: string): {
  archetype: Archetype;
  note: string;
  matched: boolean;
} {
  const tagMatches = [...prompt.matchAll(TAG_KEYWORDS)];
  const collectMatches = [...prompt.matchAll(COLLECT_KEYWORDS)];
  if (tagMatches.length === 0 && collectMatches.length === 0) {
    return {
      archetype: "collect",
      note: "archetype: collect (default template; no archetype keyword matched)",
      matched: false,
    };
  }
  const firstTag = tagMatches[0]?.index ?? Number.POSITIVE_INFINITY;
  const firstCollect = collectMatches[0]?.index ?? Number.POSITIVE_INFINITY;
  const chooseTag =
    tagMatches.length > collectMatches.length ||
    (tagMatches.length === collectMatches.length && firstTag < firstCollect);
  if (chooseTag) {
    const word = tagMatches[0]?.[0] ?? "tag";
    return {
      archetype: "tag",
      note: `archetype: tag (matched "${word}")`,
      matched: true,
    };
  }
  const word = collectMatches[0]?.[0] ?? "collect";
  return {
    archetype: "collect",
    note: `archetype: collect (matched "${word}")`,
    matched: true,
  };
}

function sanitizeName(value: string): string {
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) cleaned += char;
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

function explicitName(prompt: string): string | null {
  const match =
    /\b(?:called|named|titled)\s+["'“”‘’]?([^"'“”‘’.,!?\n]{2,48})/i.exec(
      prompt,
    );
  if (!match?.[1]) return null;
  const clause = match[1].split(
    /\s+(?:with|where|that|for|in|on|using|at)\s+/i,
  )[0];
  const name = sanitizeName(clause ?? "");
  return name === "" ? null : name;
}

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function deriveName(prompt: string, archetype: Archetype): string {
  const explicit = explicitName(prompt);
  if (explicit) {
    const chars = [...explicit];
    if (chars.length > SPEC_CAPS.name.maxLength) {
      return chars.slice(0, SPEC_CAPS.name.maxLength).join("").trim();
    }
    return explicit;
  }
  const words = prompt
    .toLowerCase()
    .match(/[a-z][a-z'-]*/g)
    ?.filter(
      (word) =>
        word.length >= 3 &&
        !NAME_STOPWORDS.has(word) &&
        !/^\d+$/.test(word) &&
        !(word in COLOR_WORDS),
    );
  const significant: string[] = [];
  for (const word of words ?? []) {
    if (!significant.includes(word)) significant.push(word);
    if (significant.length === 3) break;
  }
  if (significant.length < 2) return ARCHETYPE_DEFAULT_NAMES[archetype];
  const name = significant.map(titleCase).join(" ");
  return [...name].length <= SPEC_CAPS.name.maxLength
    ? name
    : ARCHETYPE_DEFAULT_NAMES[archetype];
}

function nameNote(prompt: string, archetype: Archetype, name: string): string {
  if (explicitName(prompt)) return `name: "${name}" (from prompt)`;
  if (name === ARCHETYPE_DEFAULT_NAMES[archetype])
    return `name: "${name}" (default)`;
  return `name: "${name}" (from prompt words)`;
}

function extractColors(
  prompt: string,
  seed: number,
  notes: string[],
): GameSpecColors {
  const found: Array<{ index: number; color: string; source: string }> = [];
  const wordPattern = new RegExp(`\\b(${COLOR_WORD_SOURCE})\\b`, "g");
  for (const match of prompt.matchAll(wordPattern)) {
    const word = match[1];
    if (!word) continue;
    const color = COLOR_WORDS[word];
    if (color) found.push({ index: match.index ?? 0, color, source: word });
  }
  const hexPattern = /#[0-9a-f]{6}\b/gi;
  for (const match of prompt.matchAll(hexPattern)) {
    found.push({
      index: match.index ?? 0,
      color: match[0].toLowerCase(),
      source: match[0],
    });
  }
  found.sort((a, b) => a.index - b.index);
  const unique: string[] = [];
  for (const entry of found) {
    if (!unique.includes(entry.color)) unique.push(entry.color);
  }
  let objects: string[];
  if (unique.length === 0) {
    objects = [...(DEFAULT_PALETTES[seed % DEFAULT_PALETTES.length] ?? [])];
    notes.push("colors.objects: default palette");
  } else {
    if (unique.length > SPEC_CAPS.colors.max) {
      notes.push(
        `colors.objects: ${unique.length} colours clamped to ${SPEC_CAPS.colors.max}`,
      );
    }
    objects = unique.slice(0, SPEC_CAPS.colors.max);
    notes.push(`colors.objects: ${objects.join(", ")} (from prompt)`);
  }

  const colorValue = `(#[0-9a-f]{6}|\\b(?:${COLOR_WORD_SOURCE})\\b)`;
  const resolveColor = (raw: string | undefined): string | null => {
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (lower.startsWith("#")) return lower;
    return COLOR_WORDS[lower] ?? null;
  };
  const backgroundMatch = new RegExp(
    `\\b(?:background|bg)\\s*(?:colou?r)?\\s*(?:is|of|=|:|to|at)?\\s*${colorValue}`,
    "i",
  ).exec(prompt);
  let background = resolveColor(backgroundMatch?.[1]);
  if (background) {
    notes.push(`colors.background: ${background} (from prompt)`);
  } else {
    background =
      DEFAULT_BACKGROUNDS[seed % DEFAULT_BACKGROUNDS.length] ?? "#0a1424";
    notes.push(`colors.background: ${background} (default)`);
  }

  const accentMatch = new RegExp(
    `\\b(?:accent|highlight|edge)\\s*(?:colou?r)?\\s*(?:is|of|=|:|to|at)?\\s*${colorValue}`,
    "i",
  ).exec(prompt);
  let accent = resolveColor(accentMatch?.[1]);
  if (accent) {
    notes.push(`colors.accent: ${accent} (from prompt)`);
  } else if (found.length > 0 && found[0]) {
    accent = found[0].color;
    notes.push(`colors.accent: ${accent} (first prompt colour)`);
  } else {
    accent =
      DEFAULT_ACCENTS[seed % DEFAULT_ACCENTS.length] ??
      DEFAULT_ACCENTS[0] ??
      "#38bdf8";
    if (accent === background) {
      accent =
        DEFAULT_ACCENTS[(seed + 1) % DEFAULT_ACCENTS.length] ?? "#a78bfa";
    }
    notes.push(`colors.accent: ${accent} (default)`);
  }
  return { background, accent, objects };
}

export interface CompiledPrompt {
  spec: GameSpec;
  notes: string[];
}

/** Compile a prompt into a valid, bounded GameSpec. Pure and deterministic: same prompt ⇒ same spec and notes. */
export function compilePrompt(rawPrompt: string): CompiledPrompt {
  const prompt = normalizePrompt(rawPrompt);
  const lower = prompt.toLowerCase();
  const seed = hashNumber(prompt);
  const notes: string[] = [];
  let recognised = false;

  const archetypeChoice = pickArchetype(lower);
  if (archetypeChoice.matched) recognised = true;
  notes.push(archetypeChoice.note);
  const archetype = archetypeChoice.archetype;

  const name = deriveName(prompt, archetype);
  if (explicitName(prompt)) recognised = true;
  notes.push(nameNote(prompt, archetype, name));
  notes.push(`goal: ${archetype} default`);

  const fieldNotes: string[] = [];
  const defaultsUsed: string[] = [];

  const maxPlayersMatch = firstNumberMatch(lower, [
    /\b(\d+)\s*[- ]?\s*(?:players?|people|friends|participants?)\b/,
  ]);
  let maxPlayers: number;
  if (maxPlayersMatch) {
    recognised = true;
    maxPlayers = clampValue(
      maxPlayersMatch.value,
      SPEC_CAPS.maxPlayers.min,
      SPEC_CAPS.maxPlayers.max,
      "maxPlayers",
      fieldNotes,
      maxPlayersMatch.source,
      true,
    );
  } else {
    maxPlayers = SPEC_CAPS.maxPlayers.default;
    defaultsUsed.push(`maxPlayers ${maxPlayers}`);
  }

  const objectMatch = OBJECT_NOUN.exec(lower);
  let objectCount: number;
  if (objectMatch?.[1]) {
    recognised = true;
    const value = Number(objectMatch[1]);
    objectCount = clampValue(
      value,
      SPEC_CAPS.objectCount.min,
      SPEC_CAPS.objectCount.max,
      "objectCount",
      fieldNotes,
      objectMatch[0].trim(),
      true,
    );
  } else {
    const qualitative: Array<[RegExp, number, string]> = [
      [
        /\b(?:few|little)\s+(?:orbs|coins|gems|crystals|stars|objects|pickups|treasures|berries|apples|fruits)\b/,
        6,
        "few",
      ],
      [
        /\b(?:many|lots of|tons of|loads of|plenty of)\s+(?:orbs|coins|gems|crystals|stars|objects|pickups|treasures|berries|apples|fruits)\b/,
        18,
        "many",
      ],
    ];
    const qual = qualitative.find(([pattern]) => pattern.test(lower));
    if (qual) {
      recognised = true;
      objectCount = clampValue(
        qual[1],
        SPEC_CAPS.objectCount.min,
        SPEC_CAPS.objectCount.max,
        "objectCount",
        fieldNotes,
        qual[2],
        true,
      );
    } else {
      objectCount = SPEC_CAPS.objectCount.default;
      defaultsUsed.push(`objectCount ${objectCount}`);
    }
  }

  const arenaMatch = firstNumberMatch(lower, [
    /(?:arena|map|world|field|board|square)\s*(?:size|width|side)?\s*(?:of|is|=|:|at)?\s*(\d+)(?:\s*(?:m|meters?|metres?|units?|ft|feet))?\b/,
    /\b(\d+)\s*(?:m|meters?|metres?|units?|ft|feet)\s*(?:wide|across|square)?\s*(?:arena|map|world|field|board)\b/,
  ]);
  const dimensions = /\b(\d+)\s*[x×]\s*(\d+)\b/.exec(lower);
  let arenaSize: number;
  if (arenaMatch) {
    recognised = true;
    arenaSize = clampValue(
      arenaMatch.value,
      SPEC_CAPS.arenaSize.min,
      SPEC_CAPS.arenaSize.max,
      "arenaSize",
      fieldNotes,
      arenaMatch.source,
      true,
    );
  } else if (dimensions?.[1] && dimensions[2]) {
    recognised = true;
    const side = Math.max(Number(dimensions[1]), Number(dimensions[2]));
    arenaSize = clampValue(
      side,
      SPEC_CAPS.arenaSize.min,
      SPEC_CAPS.arenaSize.max,
      "arenaSize",
      fieldNotes,
      `${dimensions[0].trim()} (square)`,
      true,
    );
  } else {
    const qualitative: Array<[RegExp, number, string]> = [
      [/\btiny\s+(?:arena|map|world|field|board)\b/, 12, "tiny arena"],
      [/\bsmall\s+(?:arena|map|world|field|board)\b/, 16, "small arena"],
      [
        /\b(?:medium|normal|standard)\s+(?:arena|map|world|field|board)\b/,
        24,
        "medium arena",
      ],
      [
        /\b(?:large|big)\s+(?:arena|map|world|field|board)\b/,
        36,
        "large arena",
      ],
      [
        /\b(?:huge|giant|massive)\s+(?:arena|map|world|field|board)\b/,
        44,
        "huge arena",
      ],
    ];
    const qual = qualitative.find(([pattern]) => pattern.test(lower));
    if (qual) {
      recognised = true;
      arenaSize = clampValue(
        qual[1],
        SPEC_CAPS.arenaSize.min,
        SPEC_CAPS.arenaSize.max,
        "arenaSize",
        fieldNotes,
        qual[2],
        true,
      );
    } else {
      arenaSize = SPEC_CAPS.arenaSize.default;
      defaultsUsed.push(`arenaSize ${arenaSize}`);
    }
  }

  const speedMatch = firstNumberMatch(lower, [
    /(?:speed|pace|velocity)\s*(?:of|is|=|:|at)?\s*(\d+(?:\.\d+)?)\b/,
    /\b(\d+(?:\.\d+)?)\s*(?:units?\/s|u\/s|m\/s)\b/,
  ]);
  let speed: number;
  if (speedMatch) {
    recognised = true;
    speed = clampValue(
      speedMatch.value,
      SPEC_CAPS.speed.min,
      SPEC_CAPS.speed.max,
      "speed",
      fieldNotes,
      speedMatch.source,
      false,
    );
  } else {
    const qualitative: Array<[RegExp, number, string]> = [
      [/\b(?:very fast|super fast|blazing|hyper|lightning)\b/, 10, "very fast"],
      [/\b(?:fast|quick|speedy|rapid)\b/, 8, "fast"],
      [/\b(?:slow|sluggish)\b/, 4, "slow"],
    ];
    const qual = qualitative.find(([pattern]) => pattern.test(lower));
    if (qual) {
      recognised = true;
      speed = clampValue(
        qual[1],
        SPEC_CAPS.speed.min,
        SPEC_CAPS.speed.max,
        "speed",
        fieldNotes,
        qual[2],
        false,
      );
    } else {
      speed = SPEC_CAPS.speed.default;
      defaultsUsed.push(`speed ${speed}`);
    }
  }

  const secondsMatch = firstNumberMatch(lower, [
    /\b(\d+)\s*(?:seconds?|secs?)\b/,
    /\b(\d+)\s*s\b/,
  ]);
  const minutesMatch = /\b(\d+)\s*(?:minutes?|mins?)\b/.exec(lower);
  let duration: number;
  if (secondsMatch) {
    recognised = true;
    duration = clampValue(
      secondsMatch.value,
      SPEC_CAPS.duration.min,
      SPEC_CAPS.duration.max,
      "duration",
      fieldNotes,
      secondsMatch.source,
      true,
    );
  } else if (minutesMatch?.[1]) {
    recognised = true;
    const seconds = Number(minutesMatch[1]) * 60;
    duration = clampValue(
      seconds,
      SPEC_CAPS.duration.min,
      SPEC_CAPS.duration.max,
      "duration",
      fieldNotes,
      `${minutesMatch[0].trim()} = ${seconds}s`,
      true,
    );
  } else {
    const qualitative: Array<[RegExp, number, string]> = [
      [/\b(?:quick|short)\s+(?:round|game|match)\b/, 45, "short round"],
      [/\b(?:long|marathon)\s+(?:round|game|match)\b/, 180, "long round"],
    ];
    const qual = qualitative.find(([pattern]) => pattern.test(lower));
    if (qual) {
      recognised = true;
      duration = clampValue(
        qual[1],
        SPEC_CAPS.duration.min,
        SPEC_CAPS.duration.max,
        "duration",
        fieldNotes,
        qual[2],
        true,
      );
    } else {
      duration = SPEC_CAPS.duration.default;
      defaultsUsed.push(`duration ${duration}`);
    }
  }

  const tickMatch = firstNumberMatch(lower, [
    /(?:tick(?:\s*rate)?|updates?(?:\s*rate)?|hz)\s*(?:of|is|=|:|at)?\s*(\d+)\b/,
    /\b(\d+)\s*hz\b/,
    /\b(\d+)\s*ticks?(?:\s*(?:per\s*second|\/s))?\b/,
  ]);
  let tickRate: number;
  if (tickMatch) {
    recognised = true;
    tickRate = clampValue(
      tickMatch.value,
      SPEC_CAPS.tickRate.min,
      SPEC_CAPS.tickRate.max,
      "tickRate",
      fieldNotes,
      tickMatch.source,
      true,
    );
  } else {
    tickRate = SPEC_CAPS.tickRate.default;
    defaultsUsed.push(`tickRate ${tickRate}`);
  }

  const colorNotes: string[] = [];
  const colors = extractColors(lower, seed, colorNotes);
  if (colorNotes.some((note) => note.includes("from prompt"))) {
    recognised = true;
  }

  notes.push(...fieldNotes);
  notes.push(...colorNotes);
  if (defaultsUsed.length > 0) {
    notes.push(`defaults: ${defaultsUsed.join(", ")}`);
  }
  if (!recognised) {
    notes.unshift(
      "no game terms recognised; using the default collect template",
    );
  }

  const spec: GameSpec = {
    version: SPEC_VERSION,
    archetype,
    name,
    goal: ARCHETYPE_DEFAULT_GOALS[archetype],
    arenaSize,
    objectCount,
    speed,
    colors,
    maxPlayers,
    tickRate,
    duration,
  };
  return { spec, notes };
}

export interface PlanResult {
  spec: GameSpec;
  notes: string[];
  planner: "deterministic" | "llm";
}

/** Plan a prompt: deterministic compiler first, optional LLM planner when configured, deterministic fallback on error. */
export async function planPrompt(
  prompt: string,
  options: { llm?: LlmConfig | null; fetchImpl?: typeof fetch } = {},
): Promise<PlanResult> {
  const deterministic = compilePrompt(prompt);
  const llm = options.llm ?? null;
  if (!llm) {
    return {
      spec: deterministic.spec,
      notes: deterministic.notes,
      planner: "deterministic",
    };
  }
  const result = await planWithLlm(
    llm,
    normalizePrompt(prompt),
    options.fetchImpl,
  );
  if (result.ok) {
    return {
      spec: result.spec,
      notes: [
        `planned by LLM (${llm.model})`,
        "validated against GameSpec caps",
        ...deterministic.notes,
      ],
      planner: "llm",
    };
  }
  return {
    spec: deterministic.spec,
    notes: [
      `LLM planner unavailable (${result.reason}); used deterministic compiler`,
      ...deterministic.notes,
    ],
    planner: "deterministic",
  };
}
