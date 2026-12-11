/**
 * The stand-in keys of the live test page: for trying a backers-only live without an account, a calendar or other
 * people. Nothing here is the real key store (`private-keys.ts`); it keeps nothing past the page.
 *
 * - `TestKeys` is the creator's side: period keys made in memory, one for each period the test calendar reaches, copyable as
 *   plain lines ("3:abcd...") so a tester can hand them to a "backer" window. `madeFor` limits how many periods have a key,
 *   to try a live whose next key is not ready.
 * - `PasteDesk` is the backer's side: a hand desk that holds the lines a tester pasted and answers by period.
 *
 * Alias-free: `live-backers-keys.test.mjs` drives it under `node --test`.
 */

import type {
  KeyAnswer,
  KeyDesk,
  KeyRequest,
} from "@creaton/core/storage/key-desk.ts";
import type { PeriodKeys } from "@creaton/core/storage/live-access.ts";
import {
  bytesOfHex,
  hexOf,
  KEY_BYTES,
  platformRandom,
  type RandomBytes,
} from "@creaton/core/storage/seal-lock.ts";
import { isPeriod } from "@creaton/core/storage/video-access.ts";

/** The one plan the test keys belong to. It is not a person's key, so no real desk answers for it. */
export const TEST_PLAN = "live-test-plan";
/** The most periods a test makes keys for (a live may not change its key more often than this anyway). */
export const MAX_TEST_PERIODS = 64;
/** The most lines a paste takes in. */
const MAX_LINES = 256;
/** The longest a paste may be, in characters. */
const MAX_PASTE = 64 * 1024;

/** In-memory period keys of the test plan, made the first time they are asked for. */
export class TestKeys implements PeriodKeys {
  private readonly made = new Map<number, Uint8Array>();
  private readonly random: RandomBytes;
  private readonly upTo: number;

  /** `madeFor`: keys exist only for periods 1 to this many (default and most: `MAX_TEST_PERIODS`). */
  constructor(
    madeFor: number = MAX_TEST_PERIODS,
    random: RandomBytes = platformRandom,
  ) {
    this.upTo = Math.min(Math.max(0, Math.floor(madeFor)), MAX_TEST_PERIODS);
    this.random = random;
  }

  async keyFor(plan: string, period: number): Promise<Uint8Array | null> {
    if (plan !== TEST_PLAN || !isPeriod(period)) return null;
    if (period < 1 || period > this.upTo) return null;
    let key = this.made.get(period);
    if (!key) {
      key = this.random(KEY_BYTES).slice();
      this.made.set(period, key);
    }
    return key.slice();
  }

  /** The keys made so far as lines, one per period, oldest first: "period:key". */
  lines(): string {
    return [...this.made.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([period, key]) => `${period}:${hexOf(key)}`)
      .join("\n");
  }

  /** Makes the keys for periods 1 to `count` now, so the lines hold all of them (a tester copies them before going live). */
  async makeAhead(count: number): Promise<void> {
    for (let period = 1; period <= Math.min(count, this.upTo); period++) {
      await this.keyFor(TEST_PLAN, period);
    }
  }
}

/** The lines of a paste that are a key, as period and key; and how many lines were not. */
export function parseKeyLines(text: string): {
  keys: { period: number; key: Uint8Array }[];
  skipped: number;
} {
  const keys: { period: number; key: Uint8Array }[] = [];
  let skipped = 0;
  const lines = text.slice(0, MAX_PASTE).split(/\r?\n/);
  for (const raw of lines.slice(0, MAX_LINES)) {
    const line = raw.trim();
    if (line === "") continue;
    const match = /^(\d{1,10}):([0-9a-f]{64})$/.exec(line);
    const period = match ? Number(match[1]) : -1;
    const key = match ? bytesOfHex(match[2]) : null;
    if (!match || !isPeriod(period) || period < 1 || !key) {
      skipped += 1;
      continue;
    }
    keys.push({ period, key });
  }
  if (lines.length > MAX_LINES) skipped += lines.length - MAX_LINES;
  return { keys, skipped };
}

/** A desk that answers from the keys a tester pasted. A period it was not given is "not held", at once. */
export class PasteDesk implements KeyDesk {
  private readonly keys = new Map<number, Uint8Array>();

  /** Takes in the keys of a paste (replacing a period it holds). Says how many it took and how many lines it could not read. */
  paste(text: string): { added: number; skipped: number } {
    const { keys, skipped } = parseKeyLines(text);
    let added = 0;
    for (const { period, key } of keys) {
      if (!this.keys.has(period) && this.keys.size >= MAX_TEST_PERIODS) {
        continue;
      }
      this.keys.set(period, key.slice());
      added += 1;
    }
    return { added, skipped: skipped + (keys.length - added) };
  }

  get size(): number {
    return this.keys.size;
  }

  async keyFor(request: KeyRequest): Promise<KeyAnswer> {
    if (request.signal?.aborted) return { ok: false, reason: "stopped" };
    const key =
      request.plan === TEST_PLAN ? this.keys.get(request.period) : undefined;
    return key
      ? { ok: true, key: key.slice() }
      : { ok: false, reason: "not-held" };
  }
}
