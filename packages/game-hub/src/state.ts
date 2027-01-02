import { domainHash, type JsonValue } from "@creaton/game-framework";
import type { SoftState, TransferLedgerSnapshot, WorldClockSnapshot } from "@creaton/game-world-sdk";

/** Snapshot schema version for the hub. A ruleset/schema change starts a new namespace. */
export const SAVE_VERSION = 1;

/** The only prop primitives a hub world may contain. */
export const PROP_KINDS = ["cube", "sphere", "cylinder", "pillar", "tree", "bench", "arch", "statue"] as const;
export type PropKind = (typeof PROP_KINDS)[number];

export const MAX_PROPS = 64;
export const MAX_PORTALS = 8;
export const MIN_PORTALS = 2;
export const MAX_OPS_PER_EDIT = 8;
export const MAX_OPS_PER_PLAN = 12;
export const MAX_OPS_PER_PLAN_HARD = 24;
export const MAX_PROMPT_LENGTH = 280;
export const MAX_PROP_ID_LENGTH = 128;
export const MAX_PORTAL_LABEL_LENGTH = 80;
export const MAX_GAME_NAME_LENGTH = 80;
export const MAX_URL_LENGTH = 2048;
export const MAX_DISPLAY_NAME_LENGTH = 40;
export const MIN_PROP_SCALE = 0.5;
export const MAX_PROP_SCALE = 3;
export const DEFAULT_PROP_SCALE = 1;
export const DEFAULT_PROP_YAW = 0;
export const PROP_BOUNDS_INSET = 1;
export const MAX_ABS_COORDINATE = 4096;
export const HISTORY_LIMIT = 100;
export const MAX_SAVE_HISTORY = 256;
export const MAX_HISTORY_IN_INTEREST = 50;
export const HUB_STATE_HASH_DOMAIN = "creaton.hub.state.v1";

/** Default colour per prop kind, used when a prompt or op omits `color`. */
export const DEFAULT_PROP_COLOR: Readonly<Record<PropKind, string>> = {
  cube: "#7f8fa6",
  sphere: "#c98b6b",
  cylinder: "#9aa7b4",
  pillar: "#d9d2c5",
  tree: "#4f8a5b",
  bench: "#8b5e3c",
  arch: "#c2b280",
  statue: "#c9c2b6",
};

/** One placed prop. `yaw` is in degrees, normalised to [0, 360). */
export interface HubProp {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  color: string;
}

export interface HubPortalTarget {
  kind: "play";
  gameName: string;
  url: string;
}

export interface HubPortal {
  id: string;
  label: string;
  x: number;
  z: number;
  yaw: number;
  target: HubPortalTarget;
}

/** Config input for a seed prop; yaw/scale/color take defaults when omitted. */
export interface HubPropInput {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  yaw?: number;
  scale?: number;
  color?: string;
}

/** Config input for a portal; yaw defaults to 0 when omitted. */
export interface HubPortalInput {
  id: string;
  label: string;
  x: number;
  z: number;
  yaw?: number;
  target: HubPortalTarget;
}

export interface HubBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface HubSpawn {
  x: number;
  z: number;
  yaw: number;
}

export type EditOp =
  | {
      op: "placeProp";
      prop: { kind: PropKind; x: number; z: number; yaw?: number; scale?: number; color?: string };
    }
  | { op: "removeProp"; id: string }
  | { op: "setProp"; id: string; x?: number; z?: number; yaw?: number; scale?: number; color?: string };

/** Provenance attached to a revision committed from a validated prompt plan. */
export interface HubRevisionPlan {
  planId: string;
  provider: "deterministic" | "llm";
  model?: string;
  confidence: number;
}

/**
 * One applied revision. `props` is the complete prop list after the revision;
 * it is persisted (not sent to clients) so rollback stays possible after the
 * history is trimmed to its cap.
 */
export interface HubRevision {
  revision: number;
  at: number;
  authorPubkey: string;
  prompt?: string;
  ops: EditOp[];
  rollbackOf?: number;
  plan?: HubRevisionPlan;
  stateHash: string;
  props: HubProp[];
}

/** One player's persisted hub identity and last accepted position. Soft state is only `name`. */
export interface HubStoredPlayer {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  joinedAt: number;
  updatedAt: number;
}

/** Durable snapshot. Everything the host must restore after a restart lives here. */
export interface HubSave {
  version: typeof SAVE_VERSION;
  worldId: string;
  shardId: string;
  kind: "hub";
  rulesetHash: string;
  clock: WorldClockSnapshot;
  ledger: TransferLedgerSnapshot;
  revision: number;
  props: HubProp[];
  history: HubRevision[];
  players: Record<string, HubStoredPlayer>;
}

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const RULESET_HASH_RE = /^[0-9a-f]{64}$/;
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const CONTROL_CHARS_TEST = /[\u0000-\u001f\u007f]/;
const CHAT_CONTROL_CHARS_TEST = /[\u0000-\u001f\u007f\u2028\u2029]/;
const OP_NAMES = new Set(["placeProp", "removeProp", "setProp"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isUnixSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isPropKind(value: unknown): value is PropKind {
  return typeof value === "string" && (PROP_KINDS as readonly string[]).includes(value);
}

export function isValidPropId(value: unknown): value is string {
  return typeof value === "string" && ID_RE.test(value);
}

/** Wrap any finite yaw in degrees into [0, 360). */
export function wrapYawDegrees(value: number): number {
  const wrapped = ((value % 360) + 360) % 360;
  if (wrapped >= 360 || Object.is(wrapped, -0)) return 0;
  return wrapped;
}

/**
 * Validate a yaw ceiling value: finite, inside [-360, 360], then normalised to
 * [0, 360). Returns null for anything else.
 */
export function normalizeYawDegrees(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < -360 || value > 360) return null;
  return wrapYawDegrees(value);
}

export function normalizeColor(value: unknown): string | null {
  if (typeof value !== "string" || !COLOR_RE.test(value)) return null;
  return value.toLowerCase();
}

export function normalizeScale(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < MIN_PROP_SCALE || value > MAX_PROP_SCALE) {
    return null;
  }
  return value;
}

export function propColor(kind: PropKind): string {
  return DEFAULT_PROP_COLOR[kind];
}

export function insideBoundsInset(x: number, z: number, bounds: HubBounds): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return (
    x >= bounds.minX + PROP_BOUNDS_INSET &&
    x <= bounds.maxX - PROP_BOUNDS_INSET &&
    z >= bounds.minZ + PROP_BOUNDS_INSET &&
    z <= bounds.maxZ - PROP_BOUNDS_INSET
  );
}

export function insideBounds(x: number, z: number, bounds: HubBounds): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

export function cloneProp(prop: HubProp): HubProp {
  return { id: prop.id, kind: prop.kind, x: prop.x, z: prop.z, yaw: prop.yaw, scale: prop.scale, color: prop.color };
}

export function cloneProps(props: readonly HubProp[]): HubProp[] {
  return props.map(cloneProp);
}

export function clonePortal(portal: HubPortal): HubPortal {
  return {
    id: portal.id,
    label: portal.label,
    x: portal.x,
    z: portal.z,
    yaw: portal.yaw,
    target: { kind: portal.target.kind, gameName: portal.target.gameName, url: portal.target.url },
  };
}

export function clonePortals(portals: readonly HubPortal[]): HubPortal[] {
  return portals.map(clonePortal);
}

function propPayload(prop: HubProp): JsonValue {
  return {
    id: prop.id,
    kind: prop.kind,
    x: prop.x,
    z: prop.z,
    yaw: prop.yaw,
    scale: prop.scale,
    color: prop.color,
  };
}

/** Deterministic state hash over `{ revision, props }` using the framework canonical helpers. */
export function hubStateHash(revision: number, props: readonly HubProp[]): string {
  return domainHash(HUB_STATE_HASH_DOMAIN, { revision, props: props.map(propPayload) });
}

export interface Normalized<T> {
  ok: true;
  value: T;
}

export interface Rejected {
  ok: false;
  code: string;
  error: string;
}

export type NormalizeResult<T> = Normalized<T> | Rejected;

/** Validate and canonicalise one seed prop from a world definition. Missing yaw/scale/color take defaults. */
export function normalizeHubProp(raw: unknown, bounds: HubBounds): NormalizeResult<HubProp> {
  if (!isRecord(raw)) return { ok: false, code: "invalid_prop", error: "props entries must be objects" };
  if (!isValidPropId(raw.id)) {
    return { ok: false, code: "invalid_prop_id", error: "prop id must match [a-z0-9][a-z0-9._-]{0,127}" };
  }
  if (!isPropKind(raw.kind)) {
    return { ok: false, code: "invalid_prop_kind", error: `prop kind must be one of ${PROP_KINDS.join(", ")}` };
  }
  if (!finiteNumber(raw.x) || !finiteNumber(raw.z)) {
    return { ok: false, code: "invalid_position", error: "prop x and z must be finite numbers" };
  }
  if (!insideBoundsInset(raw.x, raw.z, bounds)) {
    return {
      ok: false,
      code: "out_of_bounds",
      error: `prop ${raw.id} must sit inside the bounds inset by ${PROP_BOUNDS_INSET}`,
    };
  }
  const yaw = raw.yaw === undefined ? DEFAULT_PROP_YAW : normalizeYawDegrees(raw.yaw);
  if (yaw === null) return { ok: false, code: "invalid_yaw", error: "prop yaw must be between -360 and 360 degrees" };
  const scale = raw.scale === undefined ? DEFAULT_PROP_SCALE : normalizeScale(raw.scale);
  if (scale === null) {
    return {
      ok: false,
      code: "invalid_scale",
      error: `prop scale must be between ${MIN_PROP_SCALE} and ${MAX_PROP_SCALE}`,
    };
  }
  const color = raw.color === undefined ? propColor(raw.kind) : normalizeColor(raw.color);
  if (color === null) return { ok: false, code: "invalid_color", error: "prop color must be #rrggbb" };
  return {
    ok: true,
    value: { id: raw.id, kind: raw.kind, x: raw.x, z: raw.z, yaw, scale, color },
  };
}

/** Validate and canonicalise one portal from a world definition. */
export function normalizeHubPortal(raw: unknown, bounds: HubBounds): NormalizeResult<HubPortal> {
  if (!isRecord(raw)) return { ok: false, code: "invalid_portal", error: "portals entries must be objects" };
  if (!isValidPropId(raw.id)) {
    return { ok: false, code: "invalid_portal_id", error: "portal id must match [a-z0-9][a-z0-9._-]{0,127}" };
  }
  if (typeof raw.label !== "string" || raw.label.trim().length === 0) {
    return { ok: false, code: "invalid_portal_label", error: "portal label is required" };
  }
  const label = raw.label.trim();
  if (label.length > MAX_PORTAL_LABEL_LENGTH) {
    return {
      ok: false,
      code: "invalid_portal_label",
      error: `portal label must be at most ${MAX_PORTAL_LABEL_LENGTH} characters`,
    };
  }
  if (CONTROL_CHARS_TEST.test(label)) {
    return { ok: false, code: "invalid_portal_label", error: "portal label must be a single line" };
  }
  if (!finiteNumber(raw.x) || !finiteNumber(raw.z)) {
    return { ok: false, code: "invalid_position", error: "portal x and z must be finite numbers" };
  }
  if (!insideBoundsInset(raw.x, raw.z, bounds)) {
    return {
      ok: false,
      code: "out_of_bounds",
      error: `portal ${raw.id} must sit inside the bounds inset by ${PROP_BOUNDS_INSET}`,
    };
  }
  const yaw = raw.yaw === undefined ? DEFAULT_PROP_YAW : normalizeYawDegrees(raw.yaw);
  if (yaw === null) return { ok: false, code: "invalid_yaw", error: "portal yaw must be between -360 and 360 degrees" };
  if (!isRecord(raw.target)) {
    return { ok: false, code: "invalid_portal_target", error: "portal target is required" };
  }
  if (raw.target.kind !== "play") {
    return { ok: false, code: "invalid_portal_target", error: 'portal target kind must be "play"' };
  }
  if (typeof raw.target.gameName !== "string" || raw.target.gameName.trim().length === 0) {
    return { ok: false, code: "invalid_portal_target", error: "portal target gameName is required" };
  }
  const gameName = raw.target.gameName.trim();
  if (gameName.length > MAX_GAME_NAME_LENGTH || CONTROL_CHARS_TEST.test(gameName)) {
    return {
      ok: false,
      code: "invalid_portal_target",
      error: `portal target gameName must be one line of at most ${MAX_GAME_NAME_LENGTH} characters`,
    };
  }
  if (typeof raw.target.url !== "string" || raw.target.url.trim().length === 0) {
    return { ok: false, code: "invalid_portal_target", error: "portal target url is required" };
  }
  const url = raw.target.url.trim();
  if (url.length > MAX_URL_LENGTH) {
    return { ok: false, code: "invalid_portal_target", error: `portal target url must be at most ${MAX_URL_LENGTH} characters` };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, code: "invalid_portal_target", error: "portal target url must be an absolute http(s) URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, code: "invalid_portal_target", error: "portal target url must use http or https" };
  }
  return {
    ok: true,
    value: { id: raw.id, label, x: raw.x, z: raw.z, yaw, target: { kind: "play", gameName, url } },
  };
}

export type ApplyOpsResult =
  | { ok: true; props: HubProp[]; ops: EditOp[] }
  | { ok: false; code: string; error: string };

export interface ApplyOpsOptions {
  bounds: HubBounds;
  /** Mint a unique prop id; called once per accepted placeProp. */
  newPropId: () => string;
  /** Maximum ops accepted in one batch. Defaults to MAX_OPS_PER_EDIT; hard cap MAX_OPS_PER_PLAN_HARD. */
  maxOps?: number;
}

function fail(code: string, error: string): Rejected {
  return { ok: false, code, error };
}

/**
 * Validate a batch of 1..maxOps (default 8) edit ops and apply them to a copy
 * of the current props. The whole batch is atomic: any invalid op returns an
 * error and leaves the caller's prop list untouched. Ops are applied in order
 * on the working copy.
 */
export function applyEditOps(
  current: readonly HubProp[],
  rawOps: unknown,
  options: ApplyOpsOptions,
): ApplyOpsResult {
  const maxOps =
    options.maxOps === undefined
      ? MAX_OPS_PER_EDIT
      : Math.max(1, Math.min(MAX_OPS_PER_PLAN_HARD, Math.floor(options.maxOps)));
  if (!Array.isArray(rawOps) || rawOps.length < 1 || rawOps.length > maxOps) {
    return fail("invalid_ops", `An edit needs between 1 and ${maxOps} ops.`);
  }
  const working = cloneProps(current);
  const normalized: EditOp[] = [];
  for (const rawOp of rawOps) {
    if (!isRecord(rawOp) || typeof rawOp.op !== "string" || !OP_NAMES.has(rawOp.op)) {
      return fail("invalid_op", 'Each op must be "placeProp", "removeProp" or "setProp".');
    }
    if (rawOp.op === "placeProp") {
      const rawProp = rawOp.prop;
      if (!isRecord(rawProp)) return fail("invalid_op", "placeProp needs a prop object.");
      if (!isPropKind(rawProp.kind)) {
        return fail("invalid_prop_kind", `Prop kind must be one of ${PROP_KINDS.join(", ")}.`);
      }
      const kind = rawProp.kind;
      if (!finiteNumber(rawProp.x) || !finiteNumber(rawProp.z)) {
        return fail("invalid_position", "Prop x and z must be finite numbers.");
      }
      if (!insideBoundsInset(rawProp.x, rawProp.z, options.bounds)) {
        return fail("out_of_bounds", `Props must sit inside the bounds inset by ${PROP_BOUNDS_INSET}.`);
      }
      const yaw = rawProp.yaw === undefined ? DEFAULT_PROP_YAW : normalizeYawDegrees(rawProp.yaw);
      if (yaw === null) return fail("invalid_yaw", "yaw must be a number between -360 and 360 degrees.");
      const scale = rawProp.scale === undefined ? DEFAULT_PROP_SCALE : normalizeScale(rawProp.scale);
      if (scale === null) {
        return fail("invalid_scale", `scale must be between ${MIN_PROP_SCALE} and ${MAX_PROP_SCALE}.`);
      }
      const color = rawProp.color === undefined ? propColor(kind) : normalizeColor(rawProp.color);
      if (color === null) return fail("invalid_color", "color must be #rrggbb.");
      if (working.length >= MAX_PROPS) {
        return fail("prop_limit_reached", `The world already holds the maximum of ${MAX_PROPS} props.`);
      }
      const id = options.newPropId();
      if (!isValidPropId(id) || working.some((prop) => prop.id === id)) {
        return fail("prop_id_unavailable", "The host could not allocate a unique prop id.");
      }
      working.push({ id, kind, x: rawProp.x, z: rawProp.z, yaw, scale, color });
      normalized.push({
        op: "placeProp",
        prop: { kind, x: rawProp.x, z: rawProp.z, yaw, scale, color },
      });
      continue;
    }
    if (rawOp.op === "removeProp") {
      if (!isValidPropId(rawOp.id)) return fail("invalid_prop_id", "removeProp needs a prop id.");
      const index = working.findIndex((prop) => prop.id === rawOp.id);
      if (index < 0) return fail("prop_not_found", `There is no prop "${rawOp.id}".`);
      working.splice(index, 1);
      normalized.push({ op: "removeProp", id: rawOp.id });
      continue;
    }
    if (!isValidPropId(rawOp.id)) return fail("invalid_prop_id", "setProp needs a prop id.");
    const index = working.findIndex((prop) => prop.id === rawOp.id);
    if (index < 0) return fail("prop_not_found", `There is no prop "${rawOp.id}".`);
    const currentProp = working[index]!;
    const allowed = new Set(["op", "id", "x", "z", "yaw", "scale", "color"]);
    for (const key of Object.keys(rawOp)) {
      if (!allowed.has(key)) return fail("invalid_op", `setProp does not accept "${key}".`);
    }
    const hasX = rawOp.x !== undefined;
    const hasZ = rawOp.z !== undefined;
    const hasYaw = rawOp.yaw !== undefined;
    const hasScale = rawOp.scale !== undefined;
    const hasColor = rawOp.color !== undefined;
    if (!hasX && !hasZ && !hasYaw && !hasScale && !hasColor) {
      return fail("invalid_op", "setProp needs at least one of x, z, yaw, scale or color.");
    }
    const nextX = hasX ? rawOp.x : currentProp.x;
    const nextZ = hasZ ? rawOp.z : currentProp.z;
    if (!finiteNumber(nextX) || !finiteNumber(nextZ)) {
      return fail("invalid_position", "Prop x and z must be finite numbers.");
    }
    if (!insideBoundsInset(nextX, nextZ, options.bounds)) {
      return fail("out_of_bounds", `Props must sit inside the bounds inset by ${PROP_BOUNDS_INSET}.`);
    }
    let nextYaw = currentProp.yaw;
    if (hasYaw) {
      const yaw = normalizeYawDegrees(rawOp.yaw);
      if (yaw === null) return fail("invalid_yaw", "yaw must be a number between -360 and 360 degrees.");
      nextYaw = yaw;
    }
    let nextScale = currentProp.scale;
    if (hasScale) {
      const scale = normalizeScale(rawOp.scale);
      if (scale === null) {
        return fail("invalid_scale", `scale must be between ${MIN_PROP_SCALE} and ${MAX_PROP_SCALE}.`);
      }
      nextScale = scale;
    }
    let nextColor = currentProp.color;
    if (hasColor) {
      const color = normalizeColor(rawOp.color);
      if (color === null) return fail("invalid_color", "color must be #rrggbb.");
      nextColor = color;
    }
    working[index] = {
      id: currentProp.id,
      kind: currentProp.kind,
      x: nextX,
      z: nextZ,
      yaw: nextYaw,
      scale: nextScale,
      color: nextColor,
    };
    normalized.push({
      op: "setProp",
      id: currentProp.id,
      ...(hasX ? { x: nextX } : {}),
      ...(hasZ ? { z: nextZ } : {}),
      ...(hasYaw ? { yaw: nextYaw } : {}),
      ...(hasScale ? { scale: nextScale } : {}),
      ...(hasColor ? { color: nextColor } : {}),
    });
  }
  return { ok: true, props: working, ops: normalized };
}

/** Replace control characters, collapse whitespace and bound a display name to 40 chars. */
export function cleanDisplayName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
}

/** Stable fallback display name when a player supplies none. */
export function fallbackDisplayName(pubkey: string): string {
  return `Traveler ${pubkey.slice(0, 6)}`;
}

/** Portable soft view of one player: display name only. */
export function softStateOfPlayer(player: HubStoredPlayer | undefined): SoftState {
  if (!player) return {};
  return player.name ? { displayName: player.name } : {};
}

/**
 * Validate a soft map before the SDK importer consumes the export id. The hub
 * accepts exactly one portable key: a bounded `displayName` string.
 */
export function validateHubSoftStateMap(state: SoftState): string | null {
  try {
    for (const [key, value] of Object.entries(state)) {
      if (key !== "displayName") return "unsupported_soft_field";
      if (typeof value !== "string" || value.length > MAX_DISPLAY_NAME_LENGTH) return "invalid_display_name";
    }
    return null;
  } catch {
    return "invalid_soft_state";
  }
}

/** Create and persist the player record on first join; a returning player keeps its position. */
export function ensureHubPlayer(
  save: HubSave,
  pubkey: string,
  name: string,
  now: number,
  spawn: HubSpawn,
): HubStoredPlayer {
  const existing = save.players[pubkey];
  if (existing) return existing;
  const player: HubStoredPlayer = {
    pubkey,
    name,
    x: spawn.x,
    z: spawn.z,
    yaw: wrapYawDegrees(spawn.yaw),
    joinedAt: now,
    updatedAt: now,
  };
  save.players[pubkey] = player;
  return player;
}

/** Apply a validated soft map to a stored player; only the display name is portable. */
export function applyHubSoftState(player: HubStoredPlayer, state: SoftState): void {
  if (typeof state.displayName === "string") {
    const cleaned = cleanDisplayName(state.displayName);
    if (cleaned.length > 0) player.name = cleaned;
  }
}

export function emptyHubSave(input: {
  worldId: string;
  shardId: string;
  rulesetHash: string;
  seed: string;
  tickRateHz: number;
  props: readonly HubProp[];
  authorPubkey: string;
  now: number;
}): HubSave {
  const props = cloneProps(input.props);
  const seedRevision: HubRevision = {
    revision: 0,
    at: input.now,
    authorPubkey: input.authorPubkey,
    ops: [],
    stateHash: hubStateHash(0, props),
    props: cloneProps(props),
  };
  return {
    version: SAVE_VERSION,
    worldId: input.worldId,
    shardId: input.shardId,
    kind: "hub",
    rulesetHash: input.rulesetHash,
    clock: { seed: input.seed, tickRateHz: input.tickRateHz, elapsedSeconds: 0, tick: 0 },
    ledger: { portalNonces: [], usedExports: [], usedAuthProofs: [] },
    revision: 0,
    props,
    history: [seedRevision],
    players: {},
  };
}

function isValidStoredPlayer(pubkey: string, value: unknown): value is HubStoredPlayer {
  if (!PUBKEY_RE.test(pubkey) || !isPlainObject(value)) return false;
  if (value.pubkey !== pubkey) return false;
  if (typeof value.name !== "string" || value.name.trim().length === 0 || value.name.length > MAX_DISPLAY_NAME_LENGTH) {
    return false;
  }
  if (CONTROL_CHARS_TEST.test(value.name)) return false;
  if (!finiteNumber(value.x) || !finiteNumber(value.z)) return false;
  if (Math.abs(value.x) > MAX_ABS_COORDINATE || Math.abs(value.z) > MAX_ABS_COORDINATE) return false;
  if (!finiteNumber(value.yaw) || value.yaw < 0 || value.yaw >= 360) return false;
  if (!isUnixSeconds(value.joinedAt) || !isUnixSeconds(value.updatedAt)) return false;
  return true;
}

function isValidLedger(value: unknown): value is TransferLedgerSnapshot {
  if (!isPlainObject(value)) return false;
  for (const field of ["portalNonces", "usedExports", "usedAuthProofs"] as const) {
    const list = value[field];
    if (list === undefined) {
      if (field === "usedAuthProofs") continue;
      return false;
    }
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string" || item.length === 0 || item.length > 256)) {
      return false;
    }
  }
  return true;
}

function isValidCanonicalProp(value: unknown, seenIds: Set<string>): value is HubProp {
  if (!isPlainObject(value)) return false;
  if (!isValidPropId(value.id) || seenIds.has(value.id)) return false;
  if (!isPropKind(value.kind)) return false;
  if (!finiteNumber(value.x) || !finiteNumber(value.z)) return false;
  if (Math.abs(value.x) > MAX_ABS_COORDINATE || Math.abs(value.z) > MAX_ABS_COORDINATE) return false;
  if (!finiteNumber(value.yaw) || value.yaw < 0 || value.yaw >= 360) return false;
  if (normalizeScale(value.scale) === null) return false;
  if (typeof value.color !== "string" || normalizeColor(value.color) !== value.color) return false;
  seenIds.add(value.id);
  return true;
}

function isValidPropList(value: unknown): value is HubProp[] {
  if (!Array.isArray(value) || value.length > MAX_PROPS) return false;
  const seenIds = new Set<string>();
  for (const prop of value) {
    if (!isValidCanonicalProp(prop, seenIds)) return false;
  }
  return true;
}

function isValidOps(value: unknown): value is EditOp[] {
  if (!Array.isArray(value) || value.length > MAX_OPS_PER_PLAN_HARD) return false;
  for (const op of value) {
    if (!isPlainObject(op) || typeof op.op !== "string" || !OP_NAMES.has(op.op)) return false;
  }
  return true;
}

const PLAN_ID_RE = /^plan-[0-9a-f]{16}$/;

function isValidRevisionPlan(value: unknown): value is HubRevisionPlan {
  if (!isPlainObject(value)) return false;
  if (typeof value.planId !== "string" || !PLAN_ID_RE.test(value.planId)) return false;
  if (value.provider !== "deterministic" && value.provider !== "llm") return false;
  if (value.model !== undefined) {
    if (typeof value.model !== "string" || value.model.trim().length === 0 || value.model.length > 128) return false;
    if (value.provider !== "llm") return false;
  }
  if (typeof value.confidence !== "number" || !Number.isFinite(value.confidence)) return false;
  if (value.confidence < 0 || value.confidence > 1) return false;
  return true;
}

function isValidRevisionEntry(value: unknown, previousRevision: number | null): value is HubRevision {
  if (!isPlainObject(value)) return false;
  if (typeof value.revision !== "number" || !Number.isInteger(value.revision) || value.revision < 0) return false;
  if (previousRevision !== null && value.revision <= previousRevision) return false;
  if (!isUnixSeconds(value.at)) return false;
  if (typeof value.authorPubkey !== "string" || !PUBKEY_RE.test(value.authorPubkey)) return false;
  if (value.prompt !== undefined) {
    if (typeof value.prompt !== "string" || value.prompt.trim().length === 0 || value.prompt.length > MAX_PROMPT_LENGTH) {
      return false;
    }
  }
  if (!isValidOps(value.ops)) return false;
  if (value.plan !== undefined && !isValidRevisionPlan(value.plan)) return false;
  const isRollback = value.rollbackOf !== undefined;
  if (isRollback) {
    if (typeof value.rollbackOf !== "number" || !Number.isInteger(value.rollbackOf) || value.rollbackOf < 0) return false;
    if (value.rollbackOf >= value.revision) return false;
    if (value.ops.length !== 0) return false;
    if (value.plan !== undefined) return false;
  } else if (value.revision === 0) {
    if (value.ops.length !== 0) return false;
    if (value.plan !== undefined) return false;
  } else {
    const maxOps = value.plan === undefined ? MAX_OPS_PER_EDIT : MAX_OPS_PER_PLAN_HARD;
    if (value.ops.length < 1 || value.ops.length > maxOps) return false;
  }
  if (!isValidPropList(value.props)) return false;
  if (typeof value.stateHash !== "string" || !RULESET_HASH_RE.test(value.stateHash)) return false;
  if (value.stateHash !== hubStateHash(value.revision, value.props as HubProp[])) return false;
  return true;
}

/**
 * Structural validation for snapshots read from disk. Semantic checks against
 * the current world/ruleset/tick rate happen in the runtime. Every revision's
 * stateHash is recomputed from its props so a corrupt or tampered snapshot is
 * refused before any state is used.
 */
export function validateHubSave(value: unknown): value is HubSave {
  if (!isRecord(value)) return false;
  if (value.version !== SAVE_VERSION) return false;
  if (!isNonEmptyString(value.worldId) || !isNonEmptyString(value.shardId)) return false;
  if (value.kind !== "hub") return false;
  if (typeof value.rulesetHash !== "string" || !RULESET_HASH_RE.test(value.rulesetHash)) return false;

  const clock = value.clock;
  if (!isPlainObject(clock)) return false;
  if (!isNonEmptyString(clock.seed)) return false;
  if (typeof clock.tickRateHz !== "number" || !Number.isFinite(clock.tickRateHz) || clock.tickRateHz <= 0) return false;
  if (typeof clock.elapsedSeconds !== "number" || !Number.isFinite(clock.elapsedSeconds) || clock.elapsedSeconds < 0) {
    return false;
  }
  if (typeof clock.tick !== "number" || !Number.isInteger(clock.tick) || clock.tick < 0) return false;

  if (!isValidLedger(value.ledger)) return false;

  if (typeof value.revision !== "number" || !Number.isInteger(value.revision) || value.revision < 0) return false;
  if (!isValidPropList(value.props)) return false;
  const props = value.props as HubProp[];

  if (!Array.isArray(value.history) || value.history.length < 1 || value.history.length > MAX_SAVE_HISTORY) return false;
  let previous: number | null = null;
  const byRevision = new Map<number, HubRevision>();
  for (const entry of value.history) {
    if (!isValidRevisionEntry(entry, previous)) return false;
    const revision = entry as HubRevision;
    if (byRevision.has(revision.revision)) return false;
    byRevision.set(revision.revision, revision);
    previous = revision.revision;
  }
  const latest = value.history[value.history.length - 1] as HubRevision;
  if (latest.revision !== value.revision) return false;
  if (JSON.stringify(latest.props) !== JSON.stringify(props)) return false;
  if (hubStateHash(value.revision, props) !== latest.stateHash) return false;
  for (const entry of byRevision.values()) {
    if (entry.rollbackOf === undefined) continue;
    const target = byRevision.get(entry.rollbackOf);
    if (target && JSON.stringify(target.props) !== JSON.stringify(entry.props)) return false;
  }

  if (!isPlainObject(value.players)) return false;
  for (const [pubkey, player] of Object.entries(value.players)) {
    if (!isValidStoredPlayer(pubkey, player)) return false;
  }
  return true;
}

/** History entry trimmed for `world:interest` (no prop snapshots). */
export interface HubHistoryView {
  revision: number;
  at: number;
  authorPubkey: string;
  authorName: string;
  prompt?: string;
  rollbackOf?: number;
  plan?: HubRevisionPlan;
  opCount: number;
}

export { CHAT_CONTROL_CHARS_TEST };
