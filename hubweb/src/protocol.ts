/**
 * Hub slice v0 protocol shapes and defensive parsers.
 *
 * The host is authoritative for every field here; this module only turns
 * untrusted `world:interest`, `world:event` and `world:command-result`
 * payloads into typed client state without ever throwing on a malformed
 * message. It has no DOM or Three.js dependency so it can be unit-tested.
 */

const PROP_KINDS = [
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

interface HubSpawn {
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

interface HubPortalTarget {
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

interface HubSelfView {
  pubkey: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
}

type HubPlanProvider = "deterministic" | "llm";
type HubPlanStatus = "ready" | "needs_clarification";
type HubPlanField = "x" | "z" | "yaw" | "scale" | "color";

/** Provenance stamped on a revision committed from a prompt plan. */
export interface HubPlanProvenance {
  planId: string;
  provider: HubPlanProvider;
  model?: string;
  confidence: number;
}

interface HubPlanTransform {
  x: number;
  z: number;
  yaw: number;
  scale: number;
  color: string;
}

interface HubPlanAdded {
  tempId: string;
  kind: PropKind;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  color: string;
}

interface HubPlanRemoved {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
}

interface HubPlanChanged {
  id: string;
  kind: PropKind;
  before: HubPlanTransform;
  after: HubPlanTransform;
  fields: HubPlanField[];
}

export interface HubPlanDiff {
  added: HubPlanAdded[];
  removed: HubPlanRemoved[];
  changed: HubPlanChanged[];
  propCountBefore: number;
  propCountAfter: number;
}

/** Host-owned plan preview (see packages/game-hub README, "Prompt planner"). */
export interface HubPlan {
  planId: string;
  baseRevision: number;
  baseStateHash: string;
  prompt: string;
  status: HubPlanStatus;
  ops: Record<string, unknown>[];
  summary: string;
  notes: string[];
  question?: string;
  suggestions?: string[];
  provider: HubPlanProvider;
  model?: string;
  confidence: number;
  createdAt: number;
  expiresAt: number;
  requiresConfirm: boolean;
  diff: HubPlanDiff;
  previewProps: HubProp[];
  warnings: string[];
  stale?: boolean;
}

export interface HubHistoryEntry {
  revision: number;
  at: number;
  authorPubkey: string;
  authorName: string;
  prompt?: string;
  rollbackOf?: number;
  plan?: HubPlanProvenance;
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

/** Emotes accepted by the `emote` command (must match `@creaton/game-hub`). */
export const HUB_EMOTES = ["wave", "dance", "cheer", "sit", "point"] as const;
export type HubEmote = (typeof HUB_EMOTES)[number];
const HUB_EMOTE_SET: ReadonlySet<string> = new Set(HUB_EMOTES);

/** Reactions accepted by the `react` command; the heart string includes U+FE0F. */
export const HUB_REACTIONS = ["👍", "🔥", "❤️", "😂", "👋"] as const;
export type HubReaction = (typeof HUB_REACTIONS)[number];
const HUB_REACTION_SET: ReadonlySet<string> = new Set(HUB_REACTIONS);

export function isHubEmote(value: unknown): value is HubEmote {
  return typeof value === "string" && HUB_EMOTE_SET.has(value);
}

export function isHubReaction(value: unknown): value is HubReaction {
  return typeof value === "string" && HUB_REACTION_SET.has(value);
}

interface HubEmoteEventData {
  pubkey: string;
  name: string;
  emote: HubEmote;
  seq: number;
  at: number;
  expiresAt: number;
}

interface HubReactEventData {
  pubkey: string;
  name: string;
  emoji: HubReaction;
  seq: number;
  at: number;
  expiresAt: number;
}

export type HubPresenceEventData =
  | {
      action: "joined";
      pubkey: string;
      name: string;
      at: number;
      welcome?: true;
      viaInvite?: string;
      inviterPubkey?: string;
    }
  | { action: "left"; pubkey: string; name: string; at: number };

/** Public view of a freshly created invite returned by `createInvite`. */
interface HubInviteView {
  token: string;
  issuedAt: number;
  expiresAt: number;
  worldId: string;
  shardId: string;
  inviter: string;
}

interface HubRevisionEvent {
  revision: number;
  authorPubkey: string;
  authorName: string;
  prompt?: string;
  rollbackOf?: number;
  plan?: HubPlanProvenance;
  opCount: number;
}

/** Private `hub:plan` event, sent only to the player who asked for the plan. */
type HubPlanEvent =
  | { type: "hub:plan"; planId: string; status: "ready"; plan: HubPlan }
  | {
      type: "hub:plan";
      planId: string;
      status: "failed";
      code: string;
      error: string;
    };

export type HubEvent =
  | { type: "hub:chat"; chat: HubChatMessage }
  | { type: "hub:revision"; revision: HubRevisionEvent }
  | { type: "hub:emote"; emote: HubEmoteEventData }
  | { type: "hub:react"; react: HubReactEventData }
  | { type: "hub:presence"; presence: HubPresenceEventData }
  | HubPlanEvent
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
const DEFAULT_SPAWN: HubSpawn = { x: 0, z: 0, yaw: 0 };
export const DEFAULT_PROP_COLOR = "#a8b3c7";
const SUPPORTED_PROMPT_FORMS =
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

function parseBounds(raw: unknown): HubBounds {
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

function parseSpawn(raw: unknown): HubSpawn {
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

function parsePortalTarget(raw: unknown): HubPortalTarget | null {
  if (!isRecord(raw)) return null;
  const gameName = nonEmptyString(raw.gameName);
  const url = nonEmptyString(raw.url);
  if (gameName === null || url === null) return null;
  const kind = nonEmptyString(raw.kind) ?? "play";
  return { kind, gameName, url };
}

function parsePortalSummary(raw: unknown): HubPortalSummary | null {
  if (!isRecord(raw)) return null;
  const id = nonEmptyString(raw.id);
  const label = nonEmptyString(raw.label);
  const target = parsePortalTarget(raw.target);
  if (id === null || label === null || target === null) return null;
  return { id, label, target };
}

function parsePortal(raw: unknown): HubPortal | null {
  if (!isRecord(raw)) return null;
  const summary = parsePortalSummary(raw);
  if (summary === null) return null;
  const x = finiteNumber(raw.x);
  const z = finiteNumber(raw.z);
  if (x === null || z === null) return null;
  const yaw = normalizeYaw(finiteNumber(raw.yaw) ?? 0);
  return { ...summary, x, z, yaw };
}

function parseHistoryEntry(raw: unknown): HubHistoryEntry | null {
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
  const plan = parsePlanProvenance(raw.plan);
  if (plan !== null) entry.plan = plan;
  return entry;
}

function parsePlayerView(raw: unknown): HubPlayerView | null {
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

function parseSelfView(raw: unknown): HubSelfView | null {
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
    const plan = parsePlanProvenance(fields.plan);
    if (plan !== null) event.plan = plan;
    return { type: "hub:revision", revision: event };
  }
  if (typeName === "hub:plan") {
    const planId = nonEmptyString(fields.planId);
    if (planId === null) return null;
    if (fields.status === "ready") {
      const plan = parsePlan(fields.plan);
      if (plan === null || plan.planId !== planId) return null;
      return { type: "hub:plan", planId, status: "ready", plan };
    }
    if (fields.status === "failed") {
      return {
        type: "hub:plan",
        planId,
        status: "failed",
        code: nonEmptyString(fields.code) ?? "planner_failed",
        error:
          boundedPlanText(fields.error, 200) ??
          "The planner failed. Try again.",
      };
    }
    return null;
  }
  if (typeName === "hub:emote") {
    const pubkey = nonEmptyString(fields.pubkey);
    if (pubkey === null || !isHubEmote(fields.emote)) return null;
    const at = finiteNumber(fields.at) ?? Math.floor(Date.now() / 1000);
    return {
      type: "hub:emote",
      emote: {
        pubkey,
        name: nonEmptyString(fields.name) ?? `Traveler ${pubkey.slice(0, 4)}`,
        emote: fields.emote,
        seq: finiteNumber(fields.seq) ?? 0,
        at,
        expiresAt: finiteNumber(fields.expiresAt) ?? at + 2,
      },
    };
  }
  if (typeName === "hub:react") {
    const pubkey = nonEmptyString(fields.pubkey);
    if (pubkey === null || !isHubReaction(fields.emoji)) return null;
    const at = finiteNumber(fields.at) ?? Math.floor(Date.now() / 1000);
    return {
      type: "hub:react",
      react: {
        pubkey,
        name: nonEmptyString(fields.name) ?? `Traveler ${pubkey.slice(0, 4)}`,
        emoji: fields.emoji,
        seq: finiteNumber(fields.seq) ?? 0,
        at,
        expiresAt: finiteNumber(fields.expiresAt) ?? at + 2,
      },
    };
  }
  if (typeName === "hub:presence") {
    if (fields.action !== "joined" && fields.action !== "left") return null;
    const pubkey = nonEmptyString(fields.pubkey);
    if (pubkey === null) return null;
    const name =
      nonEmptyString(fields.name) ?? `Traveler ${pubkey.slice(0, 4)}`;
    const at = finiteNumber(fields.at) ?? Math.floor(Date.now() / 1000);
    if (fields.action === "left") {
      return {
        type: "hub:presence",
        presence: { action: "left", pubkey, name, at },
      };
    }
    const presence: HubPresenceEventData = {
      action: "joined",
      pubkey,
      name,
      at,
    };
    if (fields.welcome === true) presence.welcome = true;
    const viaInvite = nonEmptyString(fields.viaInvite);
    if (viaInvite !== null) presence.viaInvite = viaInvite;
    const inviterPubkey = nonEmptyString(fields.inviterPubkey);
    if (inviterPubkey !== null) presence.inviterPubkey = inviterPubkey;
    return { type: "hub:presence", presence };
  }
  return { type: "unknown", typeName };
}

const PLAN_FIELDS: readonly HubPlanField[] = [
  "x",
  "z",
  "yaw",
  "scale",
  "color",
];
const PLAN_FIELD_SET: ReadonlySet<string> = new Set(PLAN_FIELDS);
const MAX_PLAN_NOTES = 6;
const MAX_PLAN_WARNINGS = 6;
const MAX_PLAN_SUGGESTIONS = 4;
const MAX_PLAN_OPS = 24;
const MAX_PLAN_SUMMARY = 200;
const MAX_PLAN_NOTE = 160;
const MAX_PLAN_SUGGESTION = 80;
const MAX_PLAN_WARNING = 200;
const MAX_PLAN_MODEL = 128;

function boundedPlanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function parsePlanProvider(value: unknown): HubPlanProvider | null {
  return value === "deterministic" || value === "llm" ? value : null;
}

function parsePlanKind(value: unknown): PropKind | null {
  return typeof value === "string" && PROP_KIND_SET.has(value)
    ? (value as PropKind)
    : null;
}

function parsePlanColor(value: unknown): string {
  return typeof value === "string" && COLOR_RE.test(value)
    ? value.toLowerCase()
    : DEFAULT_PROP_COLOR;
}

function parsePlanScale(value: unknown): number {
  return Math.min(3, Math.max(0.5, finiteNumber(value) ?? 1));
}

function parsePlanTransform(raw: unknown): HubPlanTransform | null {
  if (!isRecord(raw)) return null;
  const x = finiteNumber(raw.x);
  const z = finiteNumber(raw.z);
  if (x === null || z === null) return null;
  return {
    x,
    z,
    yaw: normalizeYaw(finiteNumber(raw.yaw) ?? 0),
    scale: parsePlanScale(raw.scale),
    color: parsePlanColor(raw.color),
  };
}

/** Defensive parse of a `HubPlanDiff`; malformed rows are dropped, never thrown. */
export function parsePlanDiff(raw: unknown): HubPlanDiff | null {
  if (!isRecord(raw)) return null;
  const added: HubPlanAdded[] = [];
  if (Array.isArray(raw.added)) {
    for (const item of raw.added) {
      if (!isRecord(item)) continue;
      const tempId = nonEmptyString(item.tempId);
      const kind = parsePlanKind(item.kind);
      const x = finiteNumber(item.x);
      const z = finiteNumber(item.z);
      if (tempId === null || kind === null || x === null || z === null)
        continue;
      added.push({
        tempId,
        kind,
        x,
        z,
        yaw: normalizeYaw(finiteNumber(item.yaw) ?? 0),
        scale: parsePlanScale(item.scale),
        color: parsePlanColor(item.color),
      });
    }
  }
  const removed: HubPlanRemoved[] = [];
  if (Array.isArray(raw.removed)) {
    for (const item of raw.removed) {
      if (!isRecord(item)) continue;
      const id = nonEmptyString(item.id);
      const kind = parsePlanKind(item.kind);
      const x = finiteNumber(item.x);
      const z = finiteNumber(item.z);
      if (id === null || kind === null || x === null || z === null) continue;
      removed.push({ id, kind, x, z });
    }
  }
  const changed: HubPlanChanged[] = [];
  if (Array.isArray(raw.changed)) {
    for (const item of raw.changed) {
      if (!isRecord(item)) continue;
      const id = nonEmptyString(item.id);
      const kind = parsePlanKind(item.kind);
      const before = parsePlanTransform(item.before);
      const after = parsePlanTransform(item.after);
      if (id === null || kind === null || before === null || after === null)
        continue;
      const fields: HubPlanField[] = [];
      if (Array.isArray(item.fields)) {
        for (const field of item.fields) {
          if (
            typeof field === "string" &&
            PLAN_FIELD_SET.has(field) &&
            !fields.includes(field as HubPlanField)
          ) {
            fields.push(field as HubPlanField);
          }
        }
      }
      if (fields.length === 0) {
        for (const field of PLAN_FIELDS) {
          const differs =
            field === "x"
              ? before.x !== after.x
              : field === "z"
                ? before.z !== after.z
                : field === "yaw"
                  ? before.yaw !== after.yaw
                  : field === "scale"
                    ? before.scale !== after.scale
                    : before.color !== after.color;
          if (differs) fields.push(field);
        }
      }
      changed.push({ id, kind, before, after, fields });
    }
  }
  const before = finiteNumber(raw.propCountBefore);
  const after = finiteNumber(raw.propCountAfter);
  const propCountBefore = before === null ? 0 : Math.max(0, Math.trunc(before));
  const propCountAfter =
    after === null ? propCountBefore : Math.max(0, Math.trunc(after));
  return {
    added,
    removed,
    changed,
    propCountBefore,
    propCountAfter,
  };
}

/** Defensive parse of the revision provenance block (`plan` on a revision). */
function parsePlanProvenance(raw: unknown): HubPlanProvenance | null {
  if (!isRecord(raw)) return null;
  const planId = nonEmptyString(raw.planId);
  const provider = parsePlanProvider(raw.provider);
  if (planId === null || provider === null) return null;
  const confidenceRaw = finiteNumber(raw.confidence) ?? 0;
  const confidence = Math.min(1, Math.max(0, confidenceRaw));
  const model = boundedPlanText(raw.model, MAX_PLAN_MODEL);
  return {
    planId,
    provider,
    confidence,
    ...(model !== null && provider === "llm" ? { model } : {}),
  };
}

/** Defensive parse of a host plan; missing or malformed required fields return null. */
export function parsePlan(raw: unknown): HubPlan | null {
  if (!isRecord(raw)) return null;
  const planId = nonEmptyString(raw.planId);
  const baseRevision = finiteNumber(raw.baseRevision);
  const status =
    raw.status === "ready" || raw.status === "needs_clarification"
      ? raw.status
      : null;
  const provider = parsePlanProvider(raw.provider);
  if (
    planId === null ||
    baseRevision === null ||
    status === null ||
    provider === null
  )
    return null;
  const diff = parsePlanDiff(raw.diff);
  if (diff === null) return null;

  const notes: string[] = [];
  if (Array.isArray(raw.notes)) {
    for (const note of raw.notes) {
      if (notes.length >= MAX_PLAN_NOTES) break;
      const text = boundedPlanText(note, MAX_PLAN_NOTE);
      if (text !== null) notes.push(text);
    }
  }
  const suggestions: string[] = [];
  if (Array.isArray(raw.suggestions)) {
    for (const suggestion of raw.suggestions) {
      if (suggestions.length >= MAX_PLAN_SUGGESTIONS) break;
      const text = boundedPlanText(suggestion, MAX_PLAN_SUGGESTION);
      if (text !== null) suggestions.push(text);
    }
  }
  const ops: Record<string, unknown>[] = [];
  if (Array.isArray(raw.ops)) {
    for (const op of raw.ops) {
      if (ops.length >= MAX_PLAN_OPS) break;
      if (isRecord(op)) ops.push(op);
    }
  }
  const warnings: string[] = [];
  if (Array.isArray(raw.warnings)) {
    for (const warning of raw.warnings) {
      if (warnings.length >= MAX_PLAN_WARNINGS) break;
      const text = boundedPlanText(warning, MAX_PLAN_WARNING);
      if (text !== null) warnings.push(text);
    }
  }
  const previewProps = Array.isArray(raw.previewProps)
    ? raw.previewProps
        .map(parseProp)
        .filter((prop): prop is HubProp => prop !== null)
    : [];
  const confidenceRaw = finiteNumber(raw.confidence) ?? 0;
  const confidence = Math.min(1, Math.max(0, confidenceRaw));
  const createdAt = finiteNumber(raw.createdAt) ?? 0;
  const expiresAt = finiteNumber(raw.expiresAt) ?? createdAt;
  const question = boundedPlanText(raw.question, MAX_PLAN_SUMMARY);
  const model =
    provider === "llm" ? boundedPlanText(raw.model, MAX_PLAN_MODEL) : null;
  const requiresConfirm =
    typeof raw.requiresConfirm === "boolean"
      ? raw.requiresConfirm
      : diff.removed.length >= 2 ||
        diff.removed.some((prop) => prop.id.startsWith("seed-")) ||
        confidence < 0.8;
  const plan: HubPlan = {
    planId,
    baseRevision,
    baseStateHash:
      typeof raw.baseStateHash === "string" ? raw.baseStateHash : "",
    prompt: typeof raw.prompt === "string" ? raw.prompt.trim() : "",
    status,
    ops,
    summary: boundedPlanText(raw.summary, MAX_PLAN_SUMMARY) ?? "",
    notes,
    provider,
    confidence,
    createdAt,
    expiresAt,
    requiresConfirm,
    diff,
    previewProps,
    warnings,
  };
  if (question !== null) plan.question = question;
  if (suggestions.length > 0) plan.suggestions = suggestions;
  if (model !== null) plan.model = model;
  if (raw.stale === true) plan.stale = true;
  return plan;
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

function parseInviteView(raw: unknown): HubInviteView | null {
  if (!isRecord(raw)) return null;
  const token = nonEmptyString(raw.token);
  if (token === null) return null;
  return {
    token,
    issuedAt: finiteNumber(raw.issuedAt) ?? 0,
    expiresAt: finiteNumber(raw.expiresAt) ?? 0,
    worldId: typeof raw.worldId === "string" ? raw.worldId : "",
    shardId: typeof raw.shardId === "string" ? raw.shardId : "",
    inviter: typeof raw.inviter === "string" ? raw.inviter : "",
  };
}

export interface InviteOutcome {
  ok: boolean;
  invite?: HubInviteView;
  reason?: string;
  message?: string;
}

/** Read a `createInvite` result: the host invite view or a readable failure code. */
export function inviteOutcome(result: HubCommandResult): InviteOutcome {
  const nested = nestedPayload(result);
  if (!result.ok) {
    return { ok: false, ...failureFromResult(result, "invite_failed") };
  }
  if (nested && nested.ok === false) {
    return { ok: false, ...readFailure(nested, "invite_failed") };
  }
  const flat = flatRecord(result);
  const rawInvite = isRecord(nested?.invite)
    ? nested.invite
    : isRecord(flat?.invite)
      ? flat.invite
      : null;
  const invite = parseInviteView(rawInvite);
  if (invite === null) {
    return {
      ok: false,
      reason: "invalid_invite_response",
      message: "The host did not return an invite.",
    };
  }
  return { ok: true, invite };
}

export type PlanPromptOutcome =
  | { ok: true; status: "ready"; plan: HubPlan }
  | { ok: true; status: "pending"; planId: string }
  | { ok: false; reason?: string; message?: string };

function flatRecord(result: HubCommandResult): Record<string, unknown> | null {
  return isRecord(result.raw) ? result.raw : null;
}

/** Read a `planPrompt` result: deterministic ready plan or LLM pending plan id. */
export function parsePlanPromptOutcome(
  result: HubCommandResult,
): PlanPromptOutcome {
  const nested = nestedPayload(result);
  if (!result.ok || (nested && nested.ok === false)) {
    return { ok: false, ...failureFromResult(result, "plan_failed") };
  }
  const flat = flatRecord(result);
  const payload = nested ?? flat;
  if (!payload) {
    return {
      ok: false,
      reason: "invalid_plan_response",
      message: "The host sent an unreadable plan reply.",
    };
  }
  if (payload.status === "ready") {
    const plan = parsePlan(payload.plan ?? flat?.plan);
    if (plan === null) {
      return {
        ok: false,
        reason: "invalid_plan_response",
        message: "The host sent an unreadable plan.",
      };
    }
    return { ok: true, status: "ready", plan };
  }
  if (payload.status === "pending") {
    const planId =
      nonEmptyString(payload.planId) ?? nonEmptyString(flat?.planId);
    if (planId === null) {
      return {
        ok: false,
        reason: "invalid_plan_response",
        message: "The host did not send a plan id.",
      };
    }
    return { ok: true, status: "pending", planId };
  }
  return {
    ok: false,
    reason: "invalid_plan_response",
    message: "The host sent an unreadable plan reply.",
  };
}

export type ApplyPlanOutcome =
  | {
      ok: true;
      revision?: number;
      ops: Record<string, unknown>[];
      planId?: string;
      summary?: string;
      plan?: HubPlanProvenance;
    }
  | { ok: false; reason?: string; message?: string };

/** Read an `applyPlan` result: the new revision, applied ops and plan provenance. */
export function parseApplyPlanOutcome(
  result: HubCommandResult,
): ApplyPlanOutcome {
  const nested = nestedPayload(result);
  if (!result.ok) {
    return { ok: false, ...failureFromResult(result, "plan_apply_failed") };
  }
  if (nested && nested.ok === false) {
    return { ok: false, ...readFailure(nested, "plan_apply_failed") };
  }
  const flat = flatRecord(result);
  const payload = nested ?? flat;
  if (!payload) {
    return {
      ok: false,
      reason: "invalid_plan_response",
      message: "The host sent an unreadable reply.",
    };
  }
  const revision =
    finiteNumber(payload.revision) ?? finiteNumber(flat?.revision);
  const opsRaw = Array.isArray(payload.ops)
    ? payload.ops
    : Array.isArray(flat?.ops)
      ? flat.ops
      : [];
  const ops = opsRaw.filter((op): op is Record<string, unknown> =>
    isRecord(op),
  );
  const planId =
    nonEmptyString(payload.planId) ?? nonEmptyString(flat?.planId) ?? undefined;
  const summary =
    boundedPlanText(payload.summary, MAX_PLAN_SUMMARY) ??
    boundedPlanText(flat?.summary, MAX_PLAN_SUMMARY) ??
    undefined;
  const plan = parsePlanProvenance(payload.plan ?? flat?.plan) ?? undefined;
  const outcome: ApplyPlanOutcome = { ok: true, ops };
  if (revision !== null) outcome.revision = revision;
  if (planId !== undefined) outcome.planId = planId;
  if (summary !== undefined) outcome.summary = summary;
  if (plan !== undefined) outcome.plan = plan;
  return outcome;
}

export type CancelPlanOutcome =
  | {
      ok: true;
      planId?: string;
      cancelled: boolean;
      alreadyApplied: boolean;
    }
  | { ok: false; reason?: string; message?: string };

/** Read a `cancelPlan` result (`cancelled: true` or `alreadyApplied: true`). */
export function parseCancelPlanOutcome(
  result: HubCommandResult,
): CancelPlanOutcome {
  const nested = nestedPayload(result);
  if (!result.ok) {
    return { ok: false, ...failureFromResult(result, "plan_cancel_failed") };
  }
  if (nested && nested.ok === false) {
    return { ok: false, ...readFailure(nested, "plan_cancel_failed") };
  }
  const flat = flatRecord(result);
  const payload = nested ?? flat;
  if (!payload) {
    return {
      ok: false,
      reason: "invalid_plan_response",
      message: "The host sent an unreadable reply.",
    };
  }
  const planId =
    nonEmptyString(payload.planId) ?? nonEmptyString(flat?.planId) ?? undefined;
  const outcome: CancelPlanOutcome = {
    ok: true,
    cancelled: payload.cancelled === true,
    alreadyApplied: payload.alreadyApplied === true,
  };
  if (planId !== undefined) outcome.planId = planId;
  return outcome;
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
