import { Client } from "@colyseus/sdk";
import {
  buildCommandEnvelope,
  type JsonValue,
  type NostrEvent,
} from "@creaton/game-framework";
import { buildPlayerSessionProof, type NostrSigner } from "./auth.js";

/** Options sent when joining a world room; the host verifies `auth` before accepting. */
export interface WorldJoinPayload {
  playerPubkey: string;
  name: string;
  auth: NostrEvent;
  /** Host-issued invite token; sent only when the caller supplied one. */
  invite?: string;
}

/**
 * The slice of a Colyseus room the SDK uses. Kept structural so callers (and
 * tests) can provide another transport while production uses `@colyseus/sdk`.
 */
export interface WorldRoomLike {
  roomId?: string;
  sessionId?: string;
  connection?: { isOpen?: boolean };
  send(messageType: string, payload: unknown): void;
  leave(consented?: boolean): Promise<number>;
  onMessage(type: string, callback: (payload: any) => void): unknown;
  onLeave(callback: (code: number, reason?: string) => void): unknown;
}

export interface WorldRoomJoinRequest {
  hostUrl: string;
  roomType: string;
  join: WorldJoinPayload;
}

export type WorldRoomFactory = (request: WorldRoomJoinRequest) => Promise<WorldRoomLike>;

export interface WorldConnectionOptions {
  hostUrl: string;
  /** Host identity that issues the world session proof. */
  serverId: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  /** Colyseus room name the host advertises for this shard. */
  roomType: string;
  playerPubkey: string;
  /** Display name sent with the join; empty when omitted. */
  playerName?: string;
  /** Optional host-issued invite token included in the room join payload. */
  invite?: string;
  signer: NostrSigner;
  /** Lifetime of the join proof in seconds. Defaults to 120. */
  joinProofTtlSeconds?: number;
  /** Optional clock in Unix seconds for proofs/commands; defaults to the wall clock. */
  now?: () => number;
  /** Room factory; defaults to `new Client(hostUrl).joinOrCreate(roomType, join)`. */
  createRoom?: WorldRoomFactory;
}

export interface SendCommandOptions {
  /** Supply an idempotency key; otherwise one is generated. */
  commandId?: string;
  /** Unix seconds; defaults to the connection clock. */
  issuedAt?: number;
  /** Unix seconds; present on the envelope only when supplied. */
  expiresAt?: number;
}

export type InterestHandler = (payload: unknown) => void;
export type EventHandler = (event: unknown) => void;
export type CommandResultHandler = (result: unknown) => void;
export type LeaveHandler = (code: number, reason?: string) => void;

async function colyseusRoomFactory(request: WorldRoomJoinRequest): Promise<WorldRoomLike> {
  const client = new Client(request.hostUrl);
  const room = await client.joinOrCreate(request.roomType, request.join);
  return room as unknown as WorldRoomLike;
}

function requireOption(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`game-client: ${name} must be a non-empty string`);
  }
}

/**
 * One joined (or joinable) world shard. The connection owns the Colyseus room
 * lifecycle: `connect()` builds a fresh session proof and joins, `sendCommand`
 * wraps payloads in the real command envelope, and `leave()` tears the room
 * down so a caller can reconnect with a brand-new connection.
 *
 * The SDK is transport-only: interest, events and command results are exposed
 * as opaque callbacks and interpreted by the caller's genre/UI code.
 */
export class WorldConnection {
  readonly options: WorldConnectionOptions;
  private room: WorldRoomLike | null = null;
  /** Incremented by connect/leave so a stale in-flight join cannot resurrect the session. */
  private generation = 0;
  private closed = true;
  private leaveNotified = false;
  private readonly interestHandlers = new Set<InterestHandler>();
  private readonly eventHandlers = new Set<EventHandler>();
  private readonly commandResultHandlers = new Set<CommandResultHandler>();
  private readonly leaveHandlers = new Set<LeaveHandler>();

  constructor(options: WorldConnectionOptions) {
    requireOption(options.hostUrl, "hostUrl");
    requireOption(options.serverId, "serverId");
    requireOption(options.worldId, "worldId");
    requireOption(options.shardId, "shardId");
    requireOption(options.rulesetHash, "rulesetHash");
    requireOption(options.roomType, "roomType");
    requireOption(options.playerPubkey, "playerPubkey");
    if (!options.signer || typeof options.signer.signEvent !== "function") {
      throw new Error("game-client: signer must provide signEvent(template)");
    }
    this.options = options;
  }

  /** True while the room is connected and its transport is open. */
  get isOpen(): boolean {
    const room = this.room;
    if (!room || this.closed) return false;
    return !room.connection || room.connection.isOpen !== false;
  }

  get roomId(): string | null {
    return this.room?.roomId ?? null;
  }

  get sessionId(): string | null {
    return this.room?.sessionId ?? null;
  }

  /** Subscribe to `world:interest` payloads. Returns an unsubscribe function. */
  onInterest(handler: InterestHandler): () => void {
    this.interestHandlers.add(handler);
    return () => this.interestHandlers.delete(handler);
  }

  /** Subscribe to `world:event` payloads. Returns an unsubscribe function. */
  onEvent(handler: EventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  /** Subscribe to `world:command-result` payloads. Returns an unsubscribe function. */
  onCommandResult(handler: CommandResultHandler): () => void {
    this.commandResultHandlers.add(handler);
    return () => this.commandResultHandlers.delete(handler);
  }

  /** Subscribe to the room leaving (unexpected disconnect or intentional leave). */
  onLeave(handler: LeaveHandler): () => void {
    this.leaveHandlers.add(handler);
    return () => this.leaveHandlers.delete(handler);
  }

  /**
   * Build a fresh join proof and join the world's room type with
   * `{ playerPubkey, name, auth }`. Safe to call again after `leave()`; a
   * failed or superseded join never leaves the connection marked open.
   */
  async connect(): Promise<void> {
    if (this.room) throw new Error("game-client: world connection is already open or still closing");
    const generation = ++this.generation;
    this.closed = false;
    this.leaveNotified = false;
    const auth = await buildPlayerSessionProof({
      purpose: "join",
      playerPubkey: this.options.playerPubkey,
      serverId: this.options.serverId,
      worldId: this.options.worldId,
      shardId: this.options.shardId,
      signer: this.options.signer,
      ...(this.options.joinProofTtlSeconds === undefined ? {} : { ttlSeconds: this.options.joinProofTtlSeconds }),
      ...(this.options.now === undefined ? {} : { now: this.options.now() }),
    });
    if (generation !== this.generation || this.closed) {
      throw new Error("game-client: world connection was closed while building the join proof");
    }
    const createRoom = this.options.createRoom ?? colyseusRoomFactory;
    const join: WorldJoinPayload = { playerPubkey: this.options.playerPubkey, name: this.options.playerName ?? "", auth };
    if (this.options.invite !== undefined) join.invite = this.options.invite;
    const room = await createRoom({
      hostUrl: this.options.hostUrl,
      roomType: this.options.roomType,
      join,
    });
    if (generation !== this.generation || this.closed) {
      // `leave()` ran while the join was in flight: tear down the new room
      // instead of resurrecting a session the caller already disposed.
      try {
        await room.leave();
      } catch {
        // Best-effort teardown of a room the caller never received.
      }
      throw new Error("game-client: world connection was closed while joining");
    }
    this.room = room;
    room.onMessage("world:interest", (payload: unknown) => {
      for (const handler of [...this.interestHandlers]) handler(payload);
    });
    room.onMessage("world:event", (event: unknown) => {
      for (const handler of [...this.eventHandlers]) handler(event);
    });
    room.onMessage("world:command-result", (result: unknown) => {
      for (const handler of [...this.commandResultHandlers]) handler(result);
    });
    room.onLeave((code: number, reason?: string) => {
      this.finishLeave(room, code, reason);
    });
  }

  /**
   * Build the real command envelope for this world/shard/ruleset and send it on
   * `world:command`. Returns the envelope's `commandId` so callers can correlate
   * a later idempotent retry. Throws when the connection is not open.
   */
  sendCommand(type: string, payload: JsonValue, options: SendCommandOptions = {}): string {
    const room = this.room;
    if (!room || !this.isOpen) throw new Error("game-client: world connection is not open");
    const issuedAt =
      options.issuedAt ?? (this.options.now === undefined ? undefined : Math.floor(this.options.now()));
    const envelope = buildCommandEnvelope({
      playerPubkey: this.options.playerPubkey,
      worldId: this.options.worldId,
      shardId: this.options.shardId,
      rulesetHash: this.options.rulesetHash,
      type,
      payload,
      ...(options.commandId === undefined ? {} : { commandId: options.commandId }),
      ...(issuedAt === undefined ? {} : { issuedAt }),
      ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
    });
    room.send("world:command", envelope);
    return envelope.commandId;
  }

  /**
   * Close the room and notify leave handlers once. Idempotent; an in-flight
   * `connect()` is cancelled and its room torn down when it resolves.
   */
  async leave(): Promise<void> {
    this.generation += 1;
    this.closed = true;
    const room = this.room;
    if (!room) return;
    let code = 0;
    try {
      // Keep `this.room` until the room actually leaves: the room's own onLeave
      // callback (if it fires) carries the authoritative code/reason, and
      // finishLeave is idempotent when both paths run.
      code = await room.leave();
    } catch {
      // Local teardown still happened; a transport close error must not keep
      // the connection marked open or hide the caller's disconnect.
    }
    this.finishLeave(room, code);
  }

  /** Alias for {@link WorldConnection.leave}. */
  disconnect(): Promise<void> {
    return this.leave();
  }

  private finishLeave(room: WorldRoomLike, code: number, reason?: string): void {
    if (this.room !== room) return;
    this.room = null;
    this.closed = true;
    if (this.leaveNotified) return;
    this.leaveNotified = true;
    for (const handler of [...this.leaveHandlers]) handler(code, reason);
  }
}
