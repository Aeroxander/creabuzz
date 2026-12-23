import { matchMaker } from "@colyseus/core";
import { HostPackageError, type PackageStore } from "./package-store.js";

const MATCH_KEY = /^[A-Za-z0-9_-]{1,64}$/;

export class MatchError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "MatchError";
    this.status = status;
    this.code = code;
  }
}

export interface MatchHandle {
  roomId: string;
  roomName: string;
  created: boolean;
}

interface MatchRecord {
  matchKey: string;
  packageId: string;
  roomId: string;
  roomName: string;
}

export interface MatchRegistryOptions {
  store: PackageStore;
  /** Most match keys remembered. Entries whose room is gone are pruned first. */
  maxTracked?: number;
  /** Most simultaneously live/flight matches this host accepts. Defaults to the registration capacity. */
  capacity?: number;
}

/**
 * The host's match-key directory: at most one live Colyseus room per lobby (`matchKey`).
 *
 * `POST /__host/matches` is idempotent. The platform may call it again for the same lobby; if the room still exists it
 * gets the same `roomId`. If the room was disposed (for example after everyone left), a new room is created. Calls
 * racing for the same key share one creation. A different package for an existing key is a conflict, never a silent
 * switch.
 */
export class MatchRegistry {
  private readonly store: PackageStore;
  private readonly maxTracked: number;
  private readonly capacity: number;
  private readonly matches = new Map<string, MatchRecord>();
  private readonly creating = new Map<string, Promise<MatchRecord>>();

  constructor(options: MatchRegistryOptions) {
    this.store = options.store;
    this.maxTracked = Math.max(1, options.maxTracked ?? 1_000);
    this.capacity = Math.max(1, options.capacity ?? 8);
  }

  /** The live match record for a lobby, or null when this host has not opened that room. */
  get(matchKey: string): MatchRecord | null {
    return this.matches.get(matchKey) ?? null;
  }

  async ensure(matchKey: string, packageId: string): Promise<MatchHandle> {
    if (typeof matchKey !== "string" || !MATCH_KEY.test(matchKey)) {
      throw new MatchError(400, "bad_match");
    }
    if (!this.store.allows(packageId))
      throw new MatchError(404, "package_not_found");

    for (let pass = 0; pass < 3; pass += 1) {
      const existing = this.matches.get(matchKey);
      if (existing) {
        if (existing.packageId !== packageId)
          throw new MatchError(409, "match_conflict");
        if (matchMaker.getLocalRoomById(existing.roomId)) {
          return {
            roomId: existing.roomId,
            roomName: existing.roomName,
            created: false,
          };
        }
        this.matches.delete(matchKey);
      }
      const pending = this.creating.get(matchKey);
      if (pending) {
        await pending.catch(() => {});
        continue;
      }
      const work = this.create(matchKey, packageId);
      this.creating.set(matchKey, work);
      try {
        const created = await work;
        this.remember(created);
        return {
          roomId: created.roomId,
          roomName: created.roomName,
          created: true,
        };
      } finally {
        this.creating.delete(matchKey);
      }
    }
    throw new MatchError(409, "match_conflict");
  }

  private async create(
    matchKey: string,
    packageId: string,
  ): Promise<MatchRecord> {
    this.prune();
    if (this.liveCount() >= this.capacity)
      throw new MatchError(503, "at_capacity");

    let roomName: string;
    try {
      roomName = (await this.store.ensureLoaded(packageId)).roomName;
    } catch (error) {
      if (error instanceof HostPackageError)
        throw new MatchError(error.status, error.code);
      throw error;
    }
    let created: { roomId?: string };
    try {
      created = await matchMaker.createRoom(roomName, { matchKey, packageId });
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 503 || code === "busy")
        throw new MatchError(503, "at_capacity");
      throw new MatchError(500, "room_failed");
    }
    if (typeof created.roomId !== "string" || created.roomId === "") {
      throw new MatchError(500, "room_failed");
    }
    return { matchKey, packageId, roomId: created.roomId, roomName };
  }

  private remember(record: MatchRecord): void {
    this.matches.set(record.matchKey, record);
    this.prune();
    if (this.matches.size < this.maxTracked) return;
    for (const [key, match] of this.matches) {
      if (!matchMaker.getLocalRoomById(match.roomId)) {
        this.matches.delete(key);
        if (this.matches.size < this.maxTracked) return;
      }
    }
    while (this.matches.size >= this.maxTracked) {
      const oldest = this.matches.keys().next().value;
      if (oldest === undefined) return;
      this.matches.delete(oldest);
    }
  }

  /** Drop records for rooms that no longer exist. */
  prune(): void {
    for (const [key, match] of this.matches) {
      if (!matchMaker.getLocalRoomById(match.roomId)) this.matches.delete(key);
    }
  }

  private liveCount(): number {
    this.prune();
    return this.matches.size + this.creating.size;
  }
}
