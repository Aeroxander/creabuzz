/** Snapshot schema version for the persisted safety/moderation sidecar file. */
export const SAFETY_VERSION = 1 as const;

/** Sidecar file suffix stored next to the world save: `<worldId>.safety.json`. */
export const SAFETY_FILE_SUFFIX = ".safety.json";

/** Bounded ring for stored report records (used for auto-mute distinct-reporter counts). */
export const MAX_STORED_REPORTS = 500;

/** Hard ceiling accepted by safety snapshot validation for the audit ring. */
export const MAX_AUDIT_LIMIT_HARD = 5000;

/** Maximum pubkeys stored per reporter in the mute/block lists. */
export const MAX_SAFETY_LIST_ENTRIES = 256;

export const MAX_REPORT_ID_LENGTH = 128;
export const MAX_REPORT_TARGET_ID_LENGTH = 128;
export const MAX_REPORT_MESSAGE_ID_LENGTH = 128;
export const MAX_REPORT_NOTE_LENGTH = 280;
export const MAX_REASON_LENGTH = 200;
export const MAX_AUDIT_DETAIL_LENGTH = 200;

/** Targets accepted by the `report` command. */
export const REPORT_TARGET_TYPES = ["player", "chat", "prop"] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

/** Short reason enum accepted by the `report` command. */
export const REPORT_REASONS = ["harassment", "spam", "hate", "sexual", "threat", "griefing", "pii", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** Audit kinds written by the host safety baseline. */
export const AUDIT_KINDS = [
  "join",
  "leave",
  "kick",
  "ban",
  "unban",
  "report",
  "mute",
  "unmute",
  "block",
  "unblock",
  "freeze",
  "unfreeze",
  "edit",
  "rollback",
  "plan_apply",
  "invite_create",
] as const;
export type HubAuditKind = (typeof AUDIT_KINDS)[number];

/** Chat filter modes: reject the message, redact matches, or disable the filter. */
export const CHAT_FILTER_MODES = ["reject", "redact", "off"] as const;
export type ChatFilterMode = (typeof CHAT_FILTER_MODES)[number];

/** Tiny default word list for the chat filter; override with `moderation.chatBlockedWords`. */
export const DEFAULT_CHAT_BLOCKED_WORDS = ["fuck", "shit", "bitch", "asshole"] as const;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s]+/gi;
const DIGITS_PATTERN = /\d{7,}/g;
const REDACTED = "[redacted]";

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const TARGET_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f\u2028\u2029]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isValidPubkey(value: unknown): value is string {
  return typeof value === "string" && PUBKEY_RE.test(value);
}

export function isReportTargetType(value: unknown): value is ReportTargetType {
  return typeof value === "string" && (REPORT_TARGET_TYPES as readonly string[]).includes(value);
}

export function isReportReason(value: unknown): value is ReportReason {
  return typeof value === "string" && (REPORT_REASONS as readonly string[]).includes(value);
}

export function isHubAuditKind(value: unknown): value is HubAuditKind {
  return typeof value === "string" && (AUDIT_KINDS as readonly string[]).includes(value);
}

export function isChatFilterMode(value: unknown): value is ChatFilterMode {
  return typeof value === "string" && (CHAT_FILTER_MODES as readonly string[]).includes(value);
}

/** Normalize an untrusted pubkey: trim, lowercase and require 64 hex chars. */
export function normalizePubkey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return PUBKEY_RE.test(normalized) ? normalized : null;
}

/** Sanitize free-form audit detail to a single bounded line. */
export function sanitizeAuditDetail(detail: string): string {
  return detail.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, MAX_AUDIT_DETAIL_LENGTH);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function blockedWordPattern(words: readonly string[]): RegExp | null {
  const cleaned = words
    .map((word) => word.trim())
    .filter((word) => word.length > 0)
    .map((word) => `\\b${escapeRegExp(word)}\\b`);
  if (cleaned.length === 0) return null;
  return new RegExp(cleaned.join("|"), "gi");
}

export interface ChatFilterOptions {
  mode: ChatFilterMode;
  blockedWords: readonly string[];
}

export type ChatFilterResult =
  | { ok: true; text: string; filtered: boolean; categories: string[] }
  | { ok: false; code: "chat_filtered"; error: string; categories: string[] };

/**
 * Simple pattern guard for chat text: email addresses, URLs (`http(s)://` or
 * `www.`), long digit runs (7+ digits) and a small configurable word list.
 * `reject` refuses the message with code `chat_filtered`; `redact` replaces
 * each matched span with `[redacted]`; `off` skips the filter.
 */
export function filterChatText(text: string, options: ChatFilterOptions): ChatFilterResult {
  if (options.mode === "off") return { ok: true, text, filtered: false, categories: [] };
  const categories: string[] = [];
  let output = text;
  const apply = (category: string, pattern: RegExp): void => {
    pattern.lastIndex = 0;
    const matched = pattern.test(text);
    pattern.lastIndex = 0;
    if (!matched) return;
    if (!categories.includes(category)) categories.push(category);
    if (options.mode === "redact") {
      pattern.lastIndex = 0;
      output = output.replace(pattern, REDACTED);
    }
  };
  apply("email", new RegExp(EMAIL_PATTERN.source, "gi"));
  apply("url", new RegExp(URL_PATTERN.source, "gi"));
  apply("digits", new RegExp(DIGITS_PATTERN.source, "g"));
  const words = blockedWordPattern(options.blockedWords);
  if (words) apply("word", words);
  if (categories.length === 0) return { ok: true, text, filtered: false, categories: [] };
  if (options.mode === "reject") {
    return {
      ok: false,
      code: "chat_filtered",
      error: `Chat message blocked by the chat filter (${categories.join(", ")}).`,
      categories,
    };
  }
  return { ok: true, text: output, filtered: true, categories };
}

export interface HubReportRecord {
  reportId: string;
  at: number;
  /** Private: shown only in the owner-only audit log and the persisted safety file. */
  reporterPubkey: string;
  targetType: ReportTargetType;
  /** Player pubkey for `player`/`chat`; prop id for `prop`. */
  targetId: string;
  /** Present for `player`/`chat` reports (same as `targetId`). */
  targetPubkey?: string;
  messageId?: string;
  reason: ReportReason;
  note?: string;
}

export interface HubAutoMuteRecord {
  pubkey: string;
  at: number;
  until: number;
  reportCount: number;
  reason: string;
}

export interface HubBanRecord {
  pubkey: string;
  reason: string;
  at: number;
  by: string;
}

export interface HubFreezeState {
  frozen: boolean;
  reason?: string;
  at?: number;
  by?: string;
}

export interface HubAuditEntry {
  at: number;
  kind: HubAuditKind;
  actorPubkey: string;
  targetPubkey?: string;
  detail: string;
}

/** Persisted moderation state kept in `dataDir/worlds/<worldId>.safety.json`. */
export interface HubSafetyState {
  version: typeof SAFETY_VERSION;
  reports: HubReportRecord[];
  /** Per-reporter mutes: reporter pubkey -> target pubkeys hidden from that reporter. */
  mutes: Record<string, string[]>;
  /** Per-reporter blocks: reporter pubkey -> target pubkeys hidden (including movement/presence). */
  blocks: Record<string, string[]>;
  /** Auto-mutes: target pubkey -> active mute window. */
  autoMutes: Record<string, HubAutoMuteRecord>;
  bans: Record<string, HubBanRecord>;
  freeze: HubFreezeState;
  audit: HubAuditEntry[];
}

export interface HubReportPayload {
  targetType: ReportTargetType;
  /** Player/chat target pubkey or prop id. `pubkey` is accepted as an alias for player/chat. */
  targetId?: string;
  pubkey?: string;
  messageId?: string;
  reason: ReportReason;
  note?: string;
}

export interface HubReportResult {
  ok: true;
  reportId: string;
}

export interface HubReporterListResult {
  ok: true;
  pubkey: string;
  muted?: boolean;
  blocked?: boolean;
}

export interface HubAuditLogPayload {
  limit?: number;
  since?: number;
}

export interface HubAuditLogResult {
  ok: true;
  entries: HubAuditEntry[];
}

export function emptyHubSafetyState(): HubSafetyState {
  return {
    version: SAFETY_VERSION,
    reports: [],
    mutes: {},
    blocks: {},
    autoMutes: {},
    bans: {},
    freeze: { frozen: false },
    audit: [],
  };
}

function clonePubkeyLists(source: Record<string, string[]>): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [key, list] of Object.entries(source)) result[key] = [...list];
  return result;
}

export function cloneHubSafetyState(state: HubSafetyState): HubSafetyState {
  const autoMutes: Record<string, HubAutoMuteRecord> = {};
  for (const [key, record] of Object.entries(state.autoMutes)) autoMutes[key] = { ...record };
  const bans: Record<string, HubBanRecord> = {};
  for (const [key, record] of Object.entries(state.bans)) bans[key] = { ...record };
  return {
    version: SAFETY_VERSION,
    reports: state.reports.map((report) => ({ ...report })),
    mutes: clonePubkeyLists(state.mutes),
    blocks: clonePubkeyLists(state.blocks),
    autoMutes,
    bans,
    freeze: { ...state.freeze },
    audit: state.audit.map((entry) => ({ ...entry })),
  };
}

/** Append an audit entry and trim the ring to `limit` entries (oldest dropped first). */
export function pushAuditEntry(state: HubSafetyState, entry: HubAuditEntry, limit: number): void {
  state.audit.push({ ...entry, detail: sanitizeAuditDetail(entry.detail) });
  const cap = Math.max(1, Math.floor(limit));
  while (state.audit.length > cap) state.audit.shift();
}

function isValidReportRecord(value: unknown): value is HubReportRecord {
  if (!isPlainObject(value)) return false;
  if (
    typeof value.reportId !== "string" ||
    value.reportId.trim().length === 0 ||
    value.reportId.length > MAX_REPORT_ID_LENGTH
  ) {
    return false;
  }
  if (!isFiniteNonNegative(value.at)) return false;
  if (!isValidPubkey(value.reporterPubkey)) return false;
  if (!isReportTargetType(value.targetType)) return false;
  if (
    typeof value.targetId !== "string" ||
    value.targetId.length === 0 ||
    value.targetId.length > MAX_REPORT_TARGET_ID_LENGTH
  ) {
    return false;
  }
  if (value.targetType === "prop") {
    if (!TARGET_ID_RE.test(value.targetId)) return false;
    if (value.targetPubkey !== undefined) return false;
  } else {
    if (!isValidPubkey(value.targetId)) return false;
    if (value.targetPubkey !== value.targetId) return false;
  }
  if (value.messageId !== undefined) {
    if (
      typeof value.messageId !== "string" ||
      value.messageId.length === 0 ||
      value.messageId.length > MAX_REPORT_MESSAGE_ID_LENGTH
    ) {
      return false;
    }
  }
  if (!isReportReason(value.reason)) return false;
  if (value.note !== undefined) {
    if (typeof value.note !== "string" || value.note.length > MAX_REPORT_NOTE_LENGTH) return false;
  }
  return true;
}

function isValidPubkeyListMap(value: unknown): value is Record<string, string[]> {
  if (!isPlainObject(value)) return false;
  for (const [key, list] of Object.entries(value)) {
    if (!isValidPubkey(key)) return false;
    if (!Array.isArray(list) || list.length > MAX_SAFETY_LIST_ENTRIES) return false;
    const seen = new Set<string>();
    for (const item of list) {
      if (!isValidPubkey(item) || seen.has(item)) return false;
      seen.add(item);
    }
  }
  return true;
}

function isValidAutoMuteRecord(key: string, value: unknown): value is HubAutoMuteRecord {
  if (!isValidPubkey(key) || !isPlainObject(value)) return false;
  if (value.pubkey !== key) return false;
  if (!isFiniteNonNegative(value.at) || !isFiniteNonNegative(value.until)) return false;
  if (value.until < value.at) return false;
  if (typeof value.reportCount !== "number" || !Number.isInteger(value.reportCount) || value.reportCount < 1) {
    return false;
  }
  if (typeof value.reason !== "string" || value.reason.length > MAX_REASON_LENGTH) return false;
  return true;
}

function isValidBanRecord(key: string, value: unknown): value is HubBanRecord {
  if (!isValidPubkey(key) || !isPlainObject(value)) return false;
  if (value.pubkey !== key) return false;
  if (typeof value.reason !== "string" || value.reason.length > MAX_REASON_LENGTH) return false;
  if (!isFiniteNonNegative(value.at)) return false;
  if (!isValidPubkey(value.by)) return false;
  return true;
}

function isValidFreezeState(value: unknown): value is HubFreezeState {
  if (!isPlainObject(value)) return false;
  if (typeof value.frozen !== "boolean") return false;
  if (value.reason !== undefined) {
    if (typeof value.reason !== "string" || value.reason.length > MAX_REASON_LENGTH) return false;
  }
  if (value.at !== undefined && !isFiniteNonNegative(value.at)) return false;
  if (value.by !== undefined && !isValidPubkey(value.by)) return false;
  return true;
}

function isValidAuditEntry(value: unknown): value is HubAuditEntry {
  if (!isPlainObject(value)) return false;
  if (!isFiniteNonNegative(value.at)) return false;
  if (!isHubAuditKind(value.kind)) return false;
  if (!isValidPubkey(value.actorPubkey)) return false;
  if (value.targetPubkey !== undefined && !isValidPubkey(value.targetPubkey)) return false;
  if (typeof value.detail !== "string" || value.detail.length > MAX_AUDIT_DETAIL_LENGTH) return false;
  return true;
}

/** Structural validation for the persisted safety sidecar snapshot. */
export function validateHubSafetyState(value: unknown): value is HubSafetyState {
  if (!isRecord(value)) return false;
  if (value.version !== SAFETY_VERSION) return false;
  if (!Array.isArray(value.reports) || value.reports.length > MAX_STORED_REPORTS) return false;
  if (!value.reports.every(isValidReportRecord)) return false;
  if (!isValidPubkeyListMap(value.mutes)) return false;
  if (!isValidPubkeyListMap(value.blocks)) return false;
  if (!isPlainObject(value.autoMutes)) return false;
  for (const [key, record] of Object.entries(value.autoMutes)) {
    if (!isValidAutoMuteRecord(key, record)) return false;
  }
  if (!isPlainObject(value.bans)) return false;
  for (const [key, record] of Object.entries(value.bans)) {
    if (!isValidBanRecord(key, record)) return false;
  }
  if (!isValidFreezeState(value.freeze)) return false;
  if (!Array.isArray(value.audit) || value.audit.length > MAX_AUDIT_LIMIT_HARD) return false;
  if (!value.audit.every(isValidAuditEntry)) return false;
  return true;
}
