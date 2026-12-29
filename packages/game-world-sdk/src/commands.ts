import {
  validateCommandEnvelope,
  type CommandEnvelope,
  type JsonValue,
} from "@creaton/game-framework";

/** Result of executing a command. `duplicate` is added by the router on a replay. */
export type CommandResult =
  | { ok: true; result: JsonValue; duplicate?: boolean }
  | { ok: false; error: string; code?: string; duplicate?: boolean };

export interface CommandContext<S> {
  state: S;
  command: CommandEnvelope;
  /** Unix seconds supplied by the caller. */
  now: number;
}

export type CommandHandler<S> = (context: CommandContext<S>) => CommandResult | Promise<CommandResult>;

export interface CommandRouterConfig {
  worldId: string;
  shardId: string;
  rulesetHash: string;
}

export interface CommandHandleOptions {
  now?: number;
  /** The player authenticated on the transport. If supplied, it must match the envelope. */
  authenticatedPlayerPubkey?: string;
}

interface CachedResult {
  result: CommandResult;
  storedAt: number;
}

export interface IdempotencyCacheOptions {
  ttlMs?: number;
  maxPerPlayer?: number;
  /** Hard cap on player buckets; the least-recently-used bucket is evicted. */
  maxPlayers?: number;
  /** Milliseconds clock, injectable for tests. */
  now?: () => number;
}

/**
 * Bounded recent-command cache: per player, per command id, with TTL and a hard
 * maximum entries. A retried command returns the original success without
 * running the handler again, which makes every handler safe over a reconnect.
 */
export class IdempotencyCache {
  private readonly ttlMs: number;
  private readonly maxPerPlayer: number;
  private readonly maxPlayers: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, Map<string, CachedResult>>();

  constructor(options: IdempotencyCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
    this.maxPerPlayer = Math.max(1, options.maxPerPlayer ?? 256);
    this.maxPlayers = Math.max(1, options.maxPlayers ?? 1024);
    this.now = options.now ?? (() => Date.now());
  }

  /** Number of cached player buckets (for tests/diagnostics). */
  get playerCount(): number {
    return this.entries.size;
  }

  /** Look up a cached success, pruning expired entries on the way. */
  get(playerPubkey: string, commandId: string): CommandResult | undefined {
    const bucket = this.entries.get(playerPubkey);
    if (!bucket) return undefined;
    const cached = bucket.get(commandId);
    if (!cached) return undefined;
    if (this.now() - cached.storedAt > this.ttlMs) {
      bucket.delete(commandId);
      if (bucket.size === 0) this.entries.delete(playerPubkey);
      return undefined;
    }
    return cached.result;
  }

  /** Store a successful result, enforcing per-player TTL and size bounds. */
  set(playerPubkey: string, commandId: string, result: CommandResult): void {
    let bucket = this.entries.get(playerPubkey);
    if (!bucket) {
      bucket = new Map();
      this.entries.set(playerPubkey, bucket);
    }
    const now = this.now();
    for (const [key, cached] of bucket) {
      if (now - cached.storedAt > this.ttlMs) bucket.delete(key);
    }
    bucket.delete(commandId);
    bucket.set(commandId, { result, storedAt: now });
    while (bucket.size > this.maxPerPlayer) {
      const oldest = bucket.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      bucket.delete(oldest);
    }
    // Refresh this bucket's recency, then evict the oldest buckets so a
    // long-lived world with many one-off players cannot grow without bound.
    this.entries.delete(playerPubkey);
    this.entries.set(playerPubkey, bucket);
    while (this.entries.size > this.maxPlayers) {
      const oldestPlayer = this.entries.keys().next().value as string | undefined;
      if (oldestPlayer === undefined || oldestPlayer === playerPubkey) break;
      this.entries.delete(oldestPlayer);
    }
  }

  /** Drop every cached result. */
  clear(): void {
    this.entries.clear();
  }
}

/**
 * Typed command dispatch with validation and replay protection.
 *
 * Handlers mutate the authoritative state directly and return a small result;
 * clients never send final state. Successful results are cached under the
 * player + commandId key. Failed commands are not cached so a legitimate retry
 * can succeed; a duplicate successful command never executes twice.
 */
export class CommandRouter<S> {
  private readonly handlers = new Map<string, CommandHandler<S>>();
  private readonly config: CommandRouterConfig;
  private readonly cache: IdempotencyCache;
  private fallback?: CommandHandler<S>;

  constructor(config: CommandRouterConfig, cache: IdempotencyCache = new IdempotencyCache()) {
    this.config = config;
    this.cache = cache;
  }

  /** Register (or replace) the handler for a command type. */
  register(type: string, handler: CommandHandler<S>): void {
    if (!type) throw new Error("commands: type must be non-empty");
    this.handlers.set(type, handler);
  }

  /** Whether a command type has a handler. */
  has(type: string): boolean {
    return this.handlers.has(type);
  }

  /**
   * Register a handler used for command types without a specific handler. The
   * world service uses this to route optional feature-module commands through
   * the same validation and idempotency path as core commands.
   */
  setFallback(handler: CommandHandler<S>): void {
    this.fallback = handler;
  }

  /** Validate, de-duplicate and execute one command. */
  async handle(state: S, command: CommandEnvelope, options: CommandHandleOptions = {}): Promise<CommandResult> {
    const now = options.now ?? Date.now() / 1000;
    const validation = validateCommandEnvelope(command, {
      worldId: this.config.worldId,
      shardId: this.config.shardId,
      rulesetHash: this.config.rulesetHash,
      now,
    });
    if (!validation.ok) {
      return { ok: false, error: "invalid_command", code: validation.reason };
    }
    if (
      options.authenticatedPlayerPubkey !== undefined &&
      options.authenticatedPlayerPubkey !== command.playerPubkey
    ) {
      return { ok: false, error: "not_authenticated_as_player", code: "identity_mismatch" };
    }

    const cached = this.cache.get(command.playerPubkey, command.commandId);
    if (cached) return { ...cached, duplicate: true };

    const handler = this.handlers.get(command.type) ?? this.fallback;
    if (!handler) return { ok: false, error: "unknown_command", code: "unknown_command" };

    const result = await handler({ state, command, now });
    if (result.ok) {
      this.cache.set(command.playerPubkey, command.commandId, result);
    }
    return result;
  }
}
