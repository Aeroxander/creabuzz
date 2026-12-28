import path from "node:path";
import { JsonFileStore } from "@creaton/game-world-sdk";

/** Host-wide moderation state persisted in `${dataDir}/moderation.json`. */
export interface ModerationState {
  /** Pubkeys banned from joining any world on this host. Lowercase 64-char hex, sorted and deduped. */
  banned: string[];
  /** Pubkeys whose chat and emote commands are refused on every world of this host. */
  muted: string[];
}

/** Sorted, deduped copy of the moderation state for API responses. */
export type ModerationSnapshot = ModerationState;

/** Raised when a moderation pubkey is not a 64-character hex string. */
export class InvalidPubkeyError extends Error {
  constructor() {
    super("invalid_pubkey");
    this.name = "InvalidPubkeyError";
  }
}

const PUBKEY_RE = /^[0-9a-f]{64}$/;
const MODERATION_FILE = "moderation.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Normalize a pubkey at an untrusted boundary: surrounding whitespace is
 * trimmed and hex is lowercased, so uppercase input is accepted and stored in
 * canonical lowercase. Throws {@link InvalidPubkeyError} when it is not 64 hex.
 */
export function normalizeModerationPubkey(value: unknown): string {
  if (typeof value !== "string") throw new InvalidPubkeyError();
  const normalized = value.trim().toLowerCase();
  if (!PUBKEY_RE.test(normalized)) throw new InvalidPubkeyError();
  return normalized;
}

function moderationPubkeyOrNull(value: unknown): string | null {
  try {
    return normalizeModerationPubkey(value);
  } catch {
    return null;
  }
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function normalizeState(value: ModerationState): ModerationState {
  return { banned: sortedUnique(value.banned), muted: sortedUnique(value.muted) };
}

function emptyState(): ModerationState {
  return { banned: [], muted: [] };
}

/** Validate a stored moderation snapshot. Duplicates are tolerated and deduped on load. */
export function isValidModerationState(value: unknown): value is ModerationState {
  if (!isRecord(value)) return false;
  for (const key of ["banned", "muted"] as const) {
    const list = value[key];
    if (!Array.isArray(list)) return false;
    if (!list.every((item) => typeof item === "string" && PUBKEY_RE.test(item))) return false;
  }
  return true;
}

/**
 * Host-wide moderation service. State lives in one file for the whole host
 * (all worlds/shards), not per world. Mutations are serialized, persist before
 * resolving, and revert their in-memory change when the write fails so callers
 * can report failure instead of claiming durable success.
 */
export class ModerationService {
  private readonly store: JsonFileStore<ModerationState>;
  private state: ModerationState = emptyState();
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.store = new JsonFileStore<ModerationState>(path.join(dataDir, MODERATION_FILE), {
      validate: isValidModerationState,
    });
  }

  /** Load persisted state, or start empty when no moderation file exists. */
  async load(): Promise<void> {
    const snapshot = await this.enqueue(() => this.store.load());
    this.state = snapshot ? normalizeState(snapshot) : emptyState();
  }

  /** Read-only check; invalid input is never banned. */
  isBanned(pubkey: string): boolean {
    const normalized = moderationPubkeyOrNull(pubkey);
    return normalized !== null && this.state.banned.includes(normalized);
  }

  /** Read-only check; invalid input is never muted. */
  isMuted(pubkey: string): boolean {
    const normalized = moderationPubkeyOrNull(pubkey);
    return normalized !== null && this.state.muted.includes(normalized);
  }

  /** Persist a ban for any world on this host. Rejects on invalid input or write failure. */
  async ban(pubkey: string): Promise<void> {
    const normalized = normalizeModerationPubkey(pubkey);
    await this.mutate("banned", (values) => sortedUnique([...values, normalized]));
  }

  /** Persist removal of a ban. Rejects on invalid input or write failure. */
  async unban(pubkey: string): Promise<void> {
    const normalized = normalizeModerationPubkey(pubkey);
    await this.mutate("banned", (values) => values.filter((value) => value !== normalized));
  }

  /** Persist a mute for any world on this host. Rejects on invalid input or write failure. */
  async mute(pubkey: string): Promise<void> {
    const normalized = normalizeModerationPubkey(pubkey);
    await this.mutate("muted", (values) => sortedUnique([...values, normalized]));
  }

  /** Persist removal of a mute. Rejects on invalid input or write failure. */
  async unmute(pubkey: string): Promise<void> {
    const normalized = normalizeModerationPubkey(pubkey);
    await this.mutate("muted", (values) => values.filter((value) => value !== normalized));
  }

  /** Sorted copies of the banned and muted pubkey lists. */
  snapshot(): ModerationSnapshot {
    return { banned: [...this.state.banned], muted: [...this.state.muted] };
  }

  /** Wait for every queued mutation/load to settle; used by host shutdown. */
  async whenIdle(): Promise<void> {
    await this.queue;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    // Keep the queue alive after a failed task; the caller still receives the rejection.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private mutate(key: "banned" | "muted", update: (values: readonly string[]) => string[]): Promise<void> {
    return this.enqueue(async () => {
      const previous = this.state;
      const next: ModerationState = {
        banned: key === "banned" ? update(previous.banned) : previous.banned,
        muted: key === "muted" ? update(previous.muted) : previous.muted,
      };
      this.state = next;
      try {
        await this.store.save(next);
      } catch (error) {
        // The write is the source of truth: do not keep a change that was not persisted.
        this.state = previous;
        throw error;
      }
    });
  }
}
