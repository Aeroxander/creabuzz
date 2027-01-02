import { MAX_PROMPT_LENGTH, PROP_KINDS, isPropKind, type EditOp, type PropKind } from "./state.js";

export { MAX_PROMPT_LENGTH };

/** The deterministic prompt forms the host parser accepts in v0. */
export const SUPPORTED_PROMPT_FORMS = [
  "place <kind> at <x> <z> [yaw <deg>] [scale <n>] [color <#rrggbb>]",
  "move <id> to <x> <z> [yaw <deg>] [scale <n>] [color <#rrggbb>]",
  "remove <id>",
  "rollback to <revision>",
  "undo",
] as const;

export const PROMPT_HELP = `Supported prompts: ${SUPPORTED_PROMPT_FORMS.join("; ")}. Prop kinds: ${PROP_KINDS.join(", ")}.`;

export type ParsedHubPrompt =
  | { ok: true; action: "edit"; ops: EditOp[] }
  | { ok: true; action: "rollback"; toRevision: number }
  | { ok: true; action: "undo" }
  | { ok: false; reason: "unrecognized_prompt"; message: string };

const NUMBER_RE = /^-?\d+(?:\.\d+)?$/;
const COLOR_RE = /^#[0-9a-f]{6}$/;
const REVISION_RE = /^\d+$/;
const MODIFIER_KEYS = new Set(["yaw", "scale", "color"]);

function unrecognized(detail?: string): ParsedHubPrompt {
  const message = detail ? `Unrecognized prompt: ${detail}. ${PROMPT_HELP}` : `Unrecognized prompt. ${PROMPT_HELP}`;
  return { ok: false, reason: "unrecognized_prompt", message };
}

function parseNumber(token: string | undefined): number | null {
  if (token === undefined || !NUMBER_RE.test(token)) return null;
  const value = Number(token);
  return Number.isFinite(value) ? value : null;
}

interface Modifiers {
  yaw?: number;
  scale?: number;
  color?: string;
}

/** Parse trailing `yaw <deg>`, `scale <n>`, `color <#rrggbb>` modifiers in any order, each at most once. */
function parseModifiers(tokens: readonly string[], start: number): Modifiers | null {
  const modifiers: Modifiers = {};
  let index = start;
  while (index < tokens.length) {
    const key = tokens[index];
    if (key === undefined || !MODIFIER_KEYS.has(key)) return null;
    const value = tokens[index + 1];
    if (value === undefined) return null;
    if (key === "yaw") {
      if (modifiers.yaw !== undefined) return null;
      const yaw = parseNumber(value);
      if (yaw === null) return null;
      modifiers.yaw = yaw;
    } else if (key === "scale") {
      if (modifiers.scale !== undefined) return null;
      const scale = parseNumber(value);
      if (scale === null) return null;
      modifiers.scale = scale;
    } else {
      if (modifiers.color !== undefined) return null;
      if (!COLOR_RE.test(value)) return null;
      modifiers.color = value;
    }
    index += 2;
  }
  return modifiers;
}

/**
 * Deterministic prompt grammar v0, parsed host-side:
 *
 *   place <kind> at <x> <z> [yaw <deg>] [scale <n>] [color <#rrggbb>]
 *   move <id> to <x> <z> [yaw <deg>] [scale <n>] [color <#rrggbb>]
 *   remove <id>
 *   rollback to <revision>
 *   undo
 *
 * Case-insensitive and whitespace-tolerant; numbers may be negative decimals.
 * Anything else returns `{ ok: false, reason: "unrecognized_prompt" }` with the
 * supported forms in the message. Semantic checks (bounds, scale range, prop
 * existence, revision existence) happen when the ops are applied.
 */
export function parseHubPrompt(text: string): ParsedHubPrompt {
  if (typeof text !== "string") return unrecognized();
  const normalized = text.trim().toLowerCase();
  if (normalized.length === 0) return unrecognized();
  const tokens = normalized.split(/\s+/);
  const verb = tokens[0];

  if (verb === "undo") {
    if (tokens.length !== 1) return unrecognized("undo takes no arguments");
    return { ok: true, action: "undo" };
  }

  if (verb === "rollback") {
    if (tokens.length !== 3 || tokens[1] !== "to") return unrecognized("use `rollback to <revision>`");
    const revisionToken = tokens[2];
    if (revisionToken === undefined || !REVISION_RE.test(revisionToken)) {
      return unrecognized("revision must be a non-negative whole number");
    }
    const toRevision = Number(revisionToken);
    if (!Number.isSafeInteger(toRevision)) return unrecognized("revision is too large");
    return { ok: true, action: "rollback", toRevision };
  }

  if (verb === "remove") {
    if (tokens.length !== 2) return unrecognized("use `remove <id>`");
    const id = tokens[1];
    if (id === undefined) return unrecognized("use `remove <id>`");
    return { ok: true, action: "edit", ops: [{ op: "removeProp", id }] };
  }

  if (verb === "place") {
    if (tokens.length < 5 || tokens[2] !== "at") {
      return unrecognized("use `place <kind> at <x> <z>` with optional yaw, scale and color");
    }
    const kindToken = tokens[1];
    if (!isPropKind(kindToken)) {
      return unrecognized(`unknown prop kind "${kindToken ?? ""}" (choose from ${PROP_KINDS.join(", ")})`);
    }
    const x = parseNumber(tokens[3]);
    const z = parseNumber(tokens[4]);
    if (x === null || z === null) return unrecognized("x and z must be numbers");
    const modifiers = parseModifiers(tokens, 5);
    if (modifiers === null) return unrecognized("expected optional yaw <deg>, scale <n>, color <#rrggbb>");
    const kind: PropKind = kindToken;
    return {
      ok: true,
      action: "edit",
      ops: [{ op: "placeProp", prop: { kind, x, z, ...modifiers } }],
    };
  }

  if (verb === "move") {
    if (tokens.length < 5 || tokens[2] !== "to") {
      return unrecognized("use `move <id> to <x> <z>` with optional yaw, scale and color");
    }
    const id = tokens[1];
    if (id === undefined) return unrecognized("use `move <id> to <x> <z>`");
    const x = parseNumber(tokens[3]);
    const z = parseNumber(tokens[4]);
    if (x === null || z === null) return unrecognized("x and z must be numbers");
    const modifiers = parseModifiers(tokens, 5);
    if (modifiers === null) return unrecognized("expected optional yaw <deg>, scale <n>, color <#rrggbb>");
    return {
      ok: true,
      action: "edit",
      ops: [{ op: "setProp", id, x, z, ...modifiers }],
    };
  }

  return unrecognized();
}
