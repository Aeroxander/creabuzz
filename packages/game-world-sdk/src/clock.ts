import { sha256Hex } from "@creaton/game-framework";

/** Deterministic, seedable PRNG (xmur3 -> mulberry32). */
export function seededRandom(seed: string): () => number {
  const hash = sha256Hex(seed);
  let state = 0;
  for (let index = 0; index < 8; index += 1) {
    state = Math.imul(state ^ hash.charCodeAt(index), 16777619) >>> 0;
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export interface WorldClockOptions {
  /** Stable seed from which world randomness is derived. */
  seed: string;
  /** Simulation ticks per real second. */
  tickRateHz?: number;
  /** Elapsed simulation seconds; used when restoring. */
  elapsedSeconds?: number;
  /** Optional explicit tick override when restoring an older snapshot. */
  tick?: number;
}

export interface WorldClockSnapshot {
  seed: string;
  tickRateHz: number;
  elapsedSeconds: number;
  tick: number;
}

/**
 * World clock. `elapsedSeconds` is simulated time and advances only when the
 * host advances it; `tick` is a monotonic integer at `tickRateHz`. Nothing here
 * assumes a farm calendar or any other genre-specific time unit.
 */
export class WorldClock {
  readonly seed: string;
  readonly tickRateHz: number;
  private elapsed: number;
  private currentTick: number;

  constructor(options: WorldClockOptions) {
    if (!options.seed) throw new Error("clock: seed must be non-empty");
    if (!Number.isFinite(options.tickRateHz ?? 10) || (options.tickRateHz ?? 10) <= 0) {
      throw new Error("clock: tickRateHz must be positive");
    }
    if (!Number.isFinite(options.elapsedSeconds ?? 0) || (options.elapsedSeconds ?? 0) < 0) {
      throw new Error("clock: elapsedSeconds must be non-negative");
    }
    this.seed = options.seed;
    this.tickRateHz = options.tickRateHz ?? 10;
    this.elapsed = options.elapsedSeconds ?? 0;
    this.currentTick = options.tick ?? Math.floor(this.elapsed * this.tickRateHz);
  }

  get tick(): number {
    return this.currentTick;
  }

  get elapsedSeconds(): number {
    return this.elapsed;
  }

  /** Advance simulated time by `dtSeconds`, returning the new tick. */
  advance(dtSeconds: number): number {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) throw new Error("clock: dtSeconds must be non-negative");
    this.elapsed += dtSeconds;
    this.currentTick = Math.floor(this.elapsed * this.tickRateHz);
    return this.currentTick;
  }

  /** A deterministic random function for this world seed and tick. */
  random(): () => number {
    return seededRandom(`${this.seed}:${this.currentTick}`);
  }

  snapshot(): WorldClockSnapshot {
    return { seed: this.seed, tickRateHz: this.tickRateHz, elapsedSeconds: this.elapsed, tick: this.currentTick };
  }

  static fromSnapshot(snapshot: WorldClockSnapshot): WorldClock {
    return new WorldClock({
      seed: snapshot.seed,
      tickRateHz: snapshot.tickRateHz,
      elapsedSeconds: snapshot.elapsedSeconds,
      tick: snapshot.tick,
    });
  }
}
