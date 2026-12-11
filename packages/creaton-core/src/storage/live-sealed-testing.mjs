// A made-up SEALED live for the backers-only tests: pieces are real `moof` + `mdat` segments (invented frames), scrambled
// by the real `LiveSealer`, with the access block carried by every head, as the creator's page does it. `keys` holds the
// creator's period keys; `desk` makes a key desk for a viewer who holds some of them.
import { HandDesk } from "./key-desk.ts";
import { epochsForWindow, LiveSealer } from "./live-access.ts";
import { MadeUpLive } from "./live-testing.mjs";
import { segmentOf } from "./video-mux.ts";
import { hashOf } from "./video-list.ts";
import { bytesOf } from "./video-testing.mjs";

export const PLAN = "ab".repeat(32);
export const keyOf = (byte) => new Uint8Array(32).fill(byte);

/** The creator's period keys: `period -> key`. A period with no key is "not ready". */
export class MadeUpKeys {
  constructor(periods = [1]) {
    this.held = new Map(periods.map((period) => [period, keyOf(period + 40)]));
  }
  async keyFor(_plan, period) {
    const key = this.held.get(period);
    return key ? key.slice() : null;
  }
  add(period) {
    this.held.set(period, keyOf(period + 40));
  }
  /** A desk holding the keys of these periods (a backer's). */
  desk(periods) {
    const desk = new HandDesk();
    for (const period of periods) desk.add(PLAN, period, this.held.get(period));
    return desk;
  }
}

/** A real piece: a `moof` numbered `n` and a `mdat` of invented frames. */
export function clearPiece(n, seed = n) {
  const frames = Array.from({ length: 4 }, (_, i) => ({
    data: bytesOf(300 + i, seed * 7 + i),
    duration: 250,
    key: i === 0,
  }));
  return segmentOf(n, (n - 1) * 1000, frames);
}

export class SealedMadeUpLive extends MadeUpLive {
  static async begin({
    keys = new MadeUpKeys(),
    period = 1,
    clearSegments = 0,
    ...options
  } = {}) {
    const live = new SealedMadeUpLive(options);
    live.keys = keys;
    live.sealer = await LiveSealer.begin({
      plan: PLAN,
      period,
      kinds: ["picture"],
      keys,
      clearSegments,
    });
    live.clear = new Map();
    return live;
  }

  /** Closes the next piece sealed under the sealer's current key. `rekeyTo` changes the key first. */
  async closeSealed({ rekeyTo } = {}) {
    const n = this.pieces.length + 1;
    if (rekeyTo !== undefined) await this.sealer.rekey(n, rekeyTo);
    const plain = clearPiece(n);
    const [sealed] = await this.sealer.seal(n, [plain]);
    const at =
      this.pieces.length === 0
        ? 0
        : this.pieces.at(-1).at + this.pieces.at(-1).ms;
    this.files.set(hashOf(sealed), sealed);
    this.clear.set(n, plain);
    const entry = {
      n,
      at,
      ms: this.pieceMs,
      parts: [{ hash: hashOf(sealed), bytes: sealed.length }],
    };
    this.pieces.push(entry);
    return entry;
  }

  content(options) {
    const content = super.content(options);
    const first = content.pieces[0].n;
    return {
      ...content,
      access: { epochs: epochsForWindow(this.sealer.epochs, first) },
    };
  }

  /** Closes a sealed piece and sends its head. */
  async nextSealed(options = {}) {
    await this.closeSealed(options);
    return this.head(options);
  }
}

/** The key desk's deadline in a test: never reached (the desk's own answer ends the wait). */
export const neverWait = () => new Promise(() => {});

/** Lets promises, timers and the browser's crypto (which finishes on its own thread) run. */
export const settle = async () => {
  for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 2));
};
