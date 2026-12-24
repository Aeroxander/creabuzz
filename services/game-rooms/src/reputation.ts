/**
 * Host vouches — the first seeded-trust slice. A vouch is only accepted for a player the host reported joining its
 * match. One vouch per player per host per game. `trusted` marks a player in the operator's seed set or a player who
 * has joined a first-party host, so a disconnected fake host + fake-player cluster earns raw count but no trust.
 *
 * This is deliberately a two-step seed graph, not the final Trustgraphs proof: the vouch rows it persists are the
 * edges a Trustgraphs program can later consume. Rows live in a small JSON file on the game-rooms data volume.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface HostVouch {
  hostId: string;
  gameId: string;
  player: string;
  matchKey: string;
  trusted: boolean;
  createdAt: number;
}

interface FileShape {
  v: 1;
  vouches: HostVouch[];
}

function hexSet(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(/[,\s]+/)
      .map((value) => value.trim().toLowerCase())
      .filter((value) => /^[0-9a-f]{64}$/.test(value)),
  );
}

export class HostReputation {
  private readonly file: string | undefined;
  private readonly seeds: Set<string>;
  private readonly now: () => number;
  private readonly rows = new Map<string, HostVouch>();

  constructor(options: {
    file?: string;
    seeds?: readonly string[] | string;
    now?: () => number;
  } = {}) {
    this.file = options.file;
    this.now = options.now ?? (() => Date.now());
    this.seeds =
      typeof options.seeds === "string"
        ? hexSet(options.seeds)
        : new Set((options.seeds ?? []).map((v) => v.toLowerCase()));
    this.load();
  }

  private load(): void {
    if (!this.file) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as FileShape;
      if (parsed.v !== 1 || !Array.isArray(parsed.vouches)) return;
      for (const row of parsed.vouches) {
        if (
          typeof row.hostId === "string" &&
          typeof row.gameId === "string" &&
          typeof row.player === "string" &&
          typeof row.matchKey === "string"
        ) {
          this.add({ ...row, trusted: row.trusted === true });
        }
      }
    } catch {
      // Missing or unreadable reputation file: start empty; a broken write is retried atomically on the next vouch.
    }
  }

  private key(hostId: string, gameId: string, player: string): string {
    return `${hostId}\u0000${gameId}\u0000${player}`;
  }

  private add(row: HostVouch): void {
    this.rows.set(this.key(row.hostId, row.gameId, row.player), row);
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const payload: FileShape = { v: 1, vouches: [...this.rows.values()] };
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(payload));
      renameSync(temp, this.file);
    } catch {
      // Keep the in-memory reputation; the next vouch retries the atomic save.
    }
  }

  /** Seed membership or a first-party participation mark makes this player's vouch trusted. */
  isTrusted(player: string, firstPartyParticipation: boolean): boolean {
    return firstPartyParticipation || this.seeds.has(player.toLowerCase());
  }

  /**
   * Record one vouch. Returns the idempotent result for the host: raw distinct-player count and trusted count.
   * Re-vouching the same (host, game, player) changes nothing.
   */
  vouch(input: {
    hostId: string;
    gameId: string;
    player: string;
    matchKey: string;
    trusted: boolean;
  }): { vouches: number; trustedVouches: number } {
    const player = input.player.toLowerCase();
    const key = this.key(input.hostId, input.gameId, player);
    if (!this.rows.has(key)) {
      this.add({
        hostId: input.hostId,
        gameId: input.gameId,
        player,
        matchKey: input.matchKey,
        trusted: input.trusted,
        createdAt: Math.floor(this.now() / 1000),
      });
      this.save();
    }
    return this.stats(input.hostId);
  }

  stats(hostId: string): { vouches: number; trustedVouches: number } {
    let vouches = 0;
    let trustedVouches = 0;
    for (const row of this.rows.values()) {
      if (row.hostId !== hostId) continue;
      vouches += 1;
      if (row.trusted) trustedVouches += 1;
    }
    return { vouches, trustedVouches };
  }
}

/** Parse BUZZ_GAME_TRUST_SEEDS: comma/space separated 64-hex Nostr pubkeys. */
export function trustSeedsFromEnv(raw: string | undefined): string[] {
  return [...hexSet(raw)];
}
