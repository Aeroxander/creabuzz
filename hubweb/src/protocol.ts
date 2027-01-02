/**
 * Hub slice v0 protocol shapes and defensive parsers.
 *
 * The host is authoritative for every field here; this module only turns
 * untrusted `world:interest`, `world:event` and `world:command-result`
 * payloads into typed client state without ever throwing on a malformed
 * message. It has no DOM or Three.js dependency so it can be unit-tested.
 */

export const PROP_KINDS = [
  "cube",
  "sphere",
  "cylinder",
  "pillar",
  "tree",
  "bench",
  "arch",
  "statue",
] as const;
export type PropKind = (typeof PROP_KINDS)[number];
const PROP_KIND_SET: ReadonlySet<string> = new Set(PROP_KINDS);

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
  kind: string;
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

/** Portal summary returned by `enterPortal` (no coordinates required). */
export interface HubPortalSummary {
  id: string;
  label: string;
  target: HubPortalTarget;
}

export interface HubPlayerView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
}

export interface HubSelfView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
}

export interface HubHistoryEntry {
  revision: number;
  at: number;
  authorPubkey: string;
  authorName: string;
  prompt?: string;
  rollbackOf?: number;
  opCount: number;
}

export interface HubInterest {
  tick: number;
  worldTimeSeconds: number;
  serverTime: number;
  worldId: string;
  shardId: string;
  self: HubSelfView;
  players: HubPlayerView[];
  props: HubProp[];
  portals: HubPortal[];
  revision: number;
  history: HubHistoryEntry[];
}

export interface HubChatMessage {
  from: string;
  name: string;
  text: string;
  at: number;
}

export interface HubRevisionEvent {
  revision: number;
  authorPubkey: string;
  authorName: string;
  prompt?: string;
  rollbackOf?: number;
  opCount: number;
}

export type HubEvent =
  | { type: "hub:chat"; chat: HubChatMessage }
  | { type: "hub:revision"; revision: HubRevisionEvent }
  | { type: "unknown"; typeName: string };

export interface HubWorldEntry {
  worldId: string;
  name: string;
  kind: string;
  spawn?: unknown;
  bounds?: unknown;
  props?: unknown;
  portals?: unknown;
  revision?: unknown;
  propKinds?: unknown;
  manifest?: unknown;
}

export interface HubWorldInfo {
  spawn: HubSpawn;
  bounds: HubBounds;
  props: HubProp[];
  portals: HubPortal[];
  revision: number;
}

export const DEFAULT_BOUNDS: HubBounds = {
  minX: -24,
  maxX: 24,
  minZ: -24,
  maxZ: 24,
};
export const DEFAULT_SPAWN: HubSpawn = { x: 0, z: 0, yaw: 0 };
export const DEFAULT_PROP_COLOR = "#a8b3c7";
export const SUPPORTED_PROMPT_FORMS =
  "place <kind> at <x> <z> · move <id> to <x> <z> · remove <id> · rollback to <revision> · undo";

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

export function shortPubkey(pubkey: string): string {
  return pubkey.length > 10 ? `${pubkey.slice(0, 8)}…` : pubkey;
}

export function normalizeYaw(yaw: number): number {
  const wrapped = ((((yaw + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

export function parseBounds(raw: unknown): HubBounds {
  if (!isRecord(raw)) return { ...DEFAULT_BOUNDS };
  const minX = finiteNumber(raw.minX);
  const maxX = finiteNumber(raw.maxX);
  const minZ = finiteNumber(raw.minZ);
  const maxZ = finiteNumber(raw.maxZ);
  if (
    minX === null ||
    maxX === null ||
    minZ === null ||
    maxZ === null ||
    minX >= maxX ||
    minZ >= maxZ
  ) {
    return { ...DEFAULT_BOUNDS };
  }
  return { minX, maxX, minZ, maxZ };
}

export function parseSpawn(raw: unknown): HubSpawn {
  if (!isRecord(raw)) return { ...DEFAULT_SPAWN };
  const x = finiteNumber(raw.x) ?? 0;
  const z = finiteNumber(raw.z) ?? 0;
  const yaw = normalizeYaw(finiteNumber(raw.yaw) ?? 0);
  return { x, z, yaw };
}

export function parseProp(raw: unknown): HubProp | null {
  if (!isRecord(raw)) return null;
  const id = nonEmptyString(raw.id);
  const kind =
    typeof raw.kind === "string" && PROP_KIND_SET.has(raw.kind)
      ? (raw.kind as PropKind)
      : null;
  const x = finiteNumber(raw.x);
  const z = finiteNumber(raw.z);
  if (id === null || kind === null || x === null || z === null) return null;
  const color =
    typeof raw.color === "string" && COLOR_RE.test(raw.color)
      ? raw.color.toLowerCase()
      : DEFAULT_PROP_COLOR;
  const scaleRaw = finiteNumber(raw.scale) ?? 1;
  const scale = Math.min(3, Math.max(0.5, scaleRaw));
  const yaw = normalizeYaw(finiteNumber(raw.yaw) ?? 0);
  return { id, kind, x, z, yaw, scale, color };
}

export function parsePortalTarget(raw: unknown): HubPortalTarget | null {
  if (!isRecord(raw)) return null;
  const gameName = nonEmptyString(raw.gameName);
  const url = nonEmptyString(raw.url);
  if (gameName === null || url === null) return null;
  const kind = nonEmptyString(raw.kind) ?? "play";
  return { kind, gameName, url };
}

export function parsePortalSummary(raw: unknown): HubPortalSummary | null {
  if (!isRecord(raw)) return null;
  const id = nonEmptyString(raw.id);
  const label = nonEmptyString(raw.label);
  const target = parsePortalTarget(raw.target);
  if (id === null || label === null || target === null) return null;
  return { id, label, target };
}

export function parsePortal(raw: unknown): HubPortal | null {
  if (!isRecord(raw)) return null;
  const summary = parsePortalSummary(raw);
  if (summary === null) return null;
  const x = finiteNumber(raw.x);
  const z = finiteNumber(raw.z);
  if (x === null || z === null) return null;
  const yaw = normalizeYaw(finiteNumber(raw.yaw) ?? 0);
  return { ...summary, x, z, yaw };
}

export function parseHistoryEntry(raw: unknown): HubHistoryEntry | null {
  if (!isRecord(raw)) return null;
  const revision = finiteNumber(raw.revision);
  if (revision === null) return null;
  const authorPubkey =
    typeof raw.authorPubkey === "string" ? raw.authorPubkey : "";
  const authorName =
    nonEmptyString(raw.authorName) ??
    (authorPubkey ? shortPubkey(authorPubkey) : "Unknown");
  const entry: HubHistoryEntry = {
    revision,
    at: finiteNumber(raw.at) ?? 0,
    authorPubkey,
    authorName,
    opCount: finiteNumber(raw.opCount) ?? 0,
  };
  const prompt = nonEmptyString(raw.prompt);
  if (prompt !== null) entry.prompt = prompt;
  const rollbackOf = finiteNumber(raw.rollbackOf);
  if (rollbackOf !== null) entry.rollbackOf = rollbackOf;
  return entry;
}

export function parsePlayerView(raw: unknown): HubPlayerView | null {
  if (!isRecord(raw)) return null;
  const pubkey = nonEmptyString(raw.pubkey);
  if (pubkey === null) return null;
  const name = nonEmptyString(raw.name) ?? `Traveler ${pubkey.slice(0, 4)}`;
  return {
    pubkey,
    name,
    x: finiteNumber(raw.x) ?? 0,
    z: finiteNumber(raw.z) ?? 0,
    yaw: normalizeYaw(finiteNumber(raw.yaw) ?? 0),
  };
}

export function parseSelfView(raw: unknown): HubSelfView | null {
  const player = parsePlayerView(raw);
  return player;
}

export function parseInterest(raw: unknown): HubInterest | null {
  if (!isRecord(raw)) return null;
  const self = parseSelfView(raw.self);
  if (self === null) return null;
  const players = Array.isArray(raw.players)
    ? raw.players
        .map(parsePlayerView)
        .filter((player): player is HubPlayerView => player !== null)
    : [];
  const props = Array.isArray(raw.props)
    ? raw.props.map(parseProp).filter((prop): prop is HubProp => prop !== null)
    : [];
  const portals = Array.isArray(raw.portals)
    ? raw.portals
        .map(parsePortal)
        .filter((portal): portal is HubPortal => portal !== null)
    : [];
  const history = Array.isArray(raw.history)
    ? raw.history
        .map(parseHistoryEntry)
        .filter((entry): entry is HubHistoryEntry => entry !== null)
        .sort((a, b) => a.revision - b.revision)
    : [];
  return {
    tick: finiteNumber(raw.tick) ?? 0,
    worldTimeSeconds: finiteNumber(raw.worldTimeSeconds) ?? 0,
    serverTime: finiteNumber(raw.serverTime) ?? 0,
    worldId: typeof raw.worldId === "string" ? raw.worldId : "",
    shardId: typeof raw.shardId === "string" ? raw.shardId : "",
    self,
    players,
    props,
    portals,
    revision: finiteNumber(raw.revision) ?? 0,
    history,
  };
}

/**
 * Parse one `world:event`. The host wraps event fields in `data` (the gallery
 * convention: `{ type, data }`); a flat `{ type, ...fields }` event is also
 * accepted because the hub spec lists it that way.
 */
export function parseWorldEvent(raw: unknown): HubEvent | null {
  if (!isRecord(raw)) return null;
  const typeName = typeof raw.type === "string" ? raw.type : "";
  if (typeName.length === 0) return null;
  const fields = isRecord(raw.data) ? raw.data : raw;
  if (typeName === "hub:chat") {
    const from = nonEmptyString(fields.from);
    const text = typeof fields.text === "string" ? fields.text : null;
    if (from === null || text === null) return null;
    return {
      type: "hub:chat",
      chat: {
        from,
        name: nonEmptyString(fields.name) ?? `Traveler ${from.slice(0, 4)}`,
        text,
        at: finiteNumber(fields.at) ?? Math.floor(Date.now() / 1000),
      },
    };
  }
  if (typeName === "hub:revision") {
    const revision = finiteNumber(fields.revision);
    if (revision === null) return null;
    const authorPubkey =
      typeof fields.authorPubkey === "string" ? fields.authorPubkey : "";
    const event: HubRevisionEvent = {
      revision,
      authorPubkey,
      authorName:
        nonEmptyString(fields.authorName) ??
        (authorPubkey ? shortPubkey(authorPubkey) : "Unknown"),
      opCount: finiteNumber(fields.opCount) ?? 0,
    };
    const prompt = nonEmptyString(fields.prompt);
    if (prompt !== null) event.prompt = prompt;
    const rollbackOf = finiteNumber(fields.rollbackOf);
    if (rollbackOf !== null) event.rollbackOf = rollbackOf;
    return { type: "hub:revision", revision: event };
  }
  return { type: "unknown", typeName };
}

/** World info from a verified `/worlds` entry, falling back to the signed manifest gameplay block. */
export function hubWorldInfoFromEntry(
  entry: Partial<HubWorldEntry> | null | undefined,
): HubWorldInfo {
  const manifest = isRecord(entry?.manifest) ? entry.manifest : null;
  const gameplay =
    manifest && isRecord(manifest.gameplay) ? manifest.gameplay : null;
  const spawnRaw = isRecord(entry?.spawn)
    ? entry.spawn
    : gameplay && isRecord(gameplay.spawn)
      ? gameplay.spawn
      : null;
  const boundsRaw = isRecord(entry?.bounds)
    ? entry.bounds
    : gameplay && isRecord(gameplay.bounds)
      ? gameplay.bounds
      : null;
  const propsRaw = Array.isArray(entry?.props) ? entry.props : [];
  const portalsRaw = Array.isArray(entry?.portals)
    ? entry.portals
    : gameplay && Array.isArray(gameplay.portals)
      ? gameplay.portals
      : [];
  return {
    spawn: parseSpawn(spawnRaw),
    bounds: parseBounds(boundsRaw),
    props: propsRaw
      .map(parseProp)
      .filter((prop): prop is HubProp => prop !== null),
    portals: portalsRaw
      .map(parsePortal)
      .filter((portal): portal is HubPortal => portal !== null),
    revision: finiteNumber(entry?.revision) ?? 0,
  };
}

export interface HubCommandResult {
  ok: boolean;
  commandId?: string;
  error?: string;
  code?: string;
  reason?: string;
  result?: unknown;
  raw: unknown;
}

export function parseCommandResult(raw: unknown): HubCommandResult {
  if (!isRecord(raw)) {
    return {
      ok: false,
      error: "The host sent an unreadable command reply.",
      raw,
    };
  }
  const parsed: HubCommandResult = { ok: raw.ok === true, raw };
  if (typeof raw.commandId === "string") parsed.commandId = raw.commandId;
  if (typeof raw.error === "string" && raw.error.length > 0)
    parsed.error = raw.error;
  if (typeof raw.code === "string" && raw.code.length > 0)
    parsed.code = raw.code;
  if (typeof raw.reason === "string" && raw.reason.length > 0)
    parsed.reason = raw.reason;
  if ("result" in raw) parsed.result = raw.result;
  return parsed;
}

function nestedPayload(
  result: HubCommandResult,
): Record<string, unknown> | null {
  return isRecord(result.result) ? result.result : null;
}

function readFailure(
  source: Record<string, unknown>,
  fallback: string,
): { reason: string; message?: string } {
  const reason =
    nonEmptyString(source.reason) ??
    nonEmptyString(source.code) ??
    nonEmptyString(source.error) ??
    fallback;
  const message =
    nonEmptyString(source.message) ??
    nonEmptyString(source.error) ??
    nonEmptyString(source.detail) ??
    undefined;
  return message === undefined ? { reason } : { reason, message };
}

function failureFromResult(
  result: HubCommandResult,
  fallback: string,
): { reason: string; message?: string } {
  const nested = nestedPayload(result);
  if (nested) return readFailure(nested, fallback);
  return readFailure(result.raw as Record<string, unknown>, fallback);
}

export interface PromptOutcome {
  ok: boolean;
  revision?: number;
  ops?: unknown[];
  reason?: string;
  message?: string;
}

export function promptOutcome(result: HubCommandResult): PromptOutcome {
  const nested = nestedPayload(result);
  if (!result.ok) {
    const failure = failureFromResult(result, "command_failed");
    return { ok: false, ...failure };
  }
  if (nested && nested.ok === false) {
    const failure = readFailure(nested, "edit_rejected");
    return { ok: false, ...failure };
  }
  const revision = nested
    ? finiteNumber(nested.revision)
    : finiteNumber(
        result.raw && isRecord(result.raw) ? result.raw.revision : null,
      );
  const ops = nested && Array.isArray(nested.ops) ? nested.ops : undefined;
  const outcome: PromptOutcome = { ok: true };
  if (revision !== null) outcome.revision = revision;
  if (ops !== undefined) outcome.ops = ops;
  return outcome;
}

export interface RollbackOutcome {
  ok: boolean;
  revision?: number;
  reason?: string;
  message?: string;
}

export function rollbackOutcome(result: HubCommandResult): RollbackOutcome {
  const nested = nestedPayload(result);
  if (!result.ok)
    return { ok: false, ...failureFromResult(result, "rollback_failed") };
  if (nested && nested.ok === false)
    return { ok: false, ...readFailure(nested, "rollback_failed") };
  const revision = nested ? finiteNumber(nested.revision) : null;
  return revision === null ? { ok: true } : { ok: true, revision };
}

export interface PortalOutcome {
  ok: boolean;
  portal?: HubPortalSummary;
  reason?: string;
  message?: string;
}

export function portalOutcome(result: HubCommandResult): PortalOutcome {
  const nested = nestedPayload(result);
  if (!result.ok)
    return { ok: false, ...failureFromResult(result, "portal_unknown") };
  if (nested && nested.ok === false)
    return { ok: false, ...readFailure(nested, "portal_unknown") };
  const rawPortal =
    nested && isRecord(nested.portal)
      ? nested.portal
      : isRecord(nested?.result) && isRecord(nested.result.portal)
        ? nested.result.portal
        : null;
  const portal = parsePortalSummary(rawPortal);
  if (portal === null) {
    return {
      ok: false,
      reason: "portal_unknown",
      message: "The host did not return the portal target.",
    };
  }
  return { ok: true, portal };
}

/** Display text for a failed prompt/edit outcome. */
export function describePromptFailure(outcome: {
  reason?: string;
  message?: string;
}): string {
  const reason = outcome.reason ?? "edit_rejected";
  if (reason === "unrecognized_prompt") {
    if (outcome.message?.toLowerCase().includes("place"))
      return outcome.message;
    return `Unrecognized prompt. Try: ${SUPPORTED_PROMPT_FORMS}`;
  }
  if (outcome.message && outcome.message !== reason)
    return `${outcome.message} (${reason})`;
  return reason;
}

/** Display text for a failed rollback/portal/chat outcome. */
export function describeFailure(
  outcome: { reason?: string; message?: string },
  fallback: string,
): string {
  if (outcome.message && outcome.message.length > 0) return outcome.message;
  if (outcome.reason && outcome.reason.length > 0) return outcome.reason;
  return fallback;
}

/** One-line description of a revision entry for the history panel. */
export function describeRevision(entry: HubHistoryEntry): string {
  if (entry.prompt) return `“${entry.prompt}”`;
  if (entry.rollbackOf !== undefined)
    return `Restored revision r${entry.rollbackOf}`;
  if (entry.revision === 0 && entry.opCount === 0) return "Seed world";
  const count = entry.opCount;
  return count === 1 ? "1 edit" : `${count} edits`;
}

/** Format a Unix-seconds or Unix-milliseconds timestamp as local HH:MM:SS. */
export function formatRevisionTime(at: number): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  const ms = at < 1e12 ? at * 1000 : at;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function clampToBounds(
  x: number,
  z: number,
  bounds: HubBounds,
): { x: number; z: number } {
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, x)),
    z: Math.min(bounds.maxZ, Math.max(bounds.minZ, z)),
  };
}

export function distance2d(
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = ax - bx;
  const dz = az - bz;
  return Math.sqrt(dx * dx + dz * dz);
}
