// A made-up live and a made-up network for the live tests. Nothing here is real video: a "piece" is INVENTED bytes
// (byte i is (i * 31 + seed) mod 256), which is all the checking code looks at.
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";

import { signHead } from "./live-head.ts";
import { hashOf } from "./video-list.ts";

export const bytesOf = (n, seed) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

/** A creator: closes pieces one by one and signs a head after each, as the creator's page does. */
export class MadeUpLive {
  constructor({
    session = "test-live-0001",
    pieceMs = 1000,
    sound = false,
  } = {}) {
    this.session = session;
    this.pieceMs = pieceMs;
    this.secret = generateSecretKey();
    this.key = getPublicKey(this.secret);
    this.files = new Map();
    this.pieces = [];
    this.seq = 0;
    this.previous = null;
    this.headId = null;
    this.sound = sound;
    const init = bytesOf(200, 7);
    this.files.set(hashOf(init), init);
    this.tracks = [
      {
        kind: "picture",
        codec: "vp09.00.31.08",
        width: 1280,
        height: 720,
        bitsPerSecond: 2_500_000,
        init: { hash: hashOf(init), bytes: init.length },
      },
    ];
    if (sound) {
      const soundInit = bytesOf(120, 9);
      this.files.set(hashOf(soundInit), soundInit);
      this.tracks.push({
        kind: "sound",
        codec: "opus",
        width: 0,
        height: 0,
        bitsPerSecond: 64_000,
        init: { hash: hashOf(soundInit), bytes: soundInit.length },
      });
    }
  }

  /** Closes the next piece (its files exist) and returns its entry. */
  closePiece() {
    const n = this.pieces.length + 1;
    const at =
      this.pieces.length === 0
        ? 0
        : this.pieces.at(-1).at + this.pieces.at(-1).ms;
    const parts = [];
    const picture = bytesOf(900 + n, n);
    this.files.set(hashOf(picture), picture);
    parts.push({ hash: hashOf(picture), bytes: picture.length });
    if (this.sound) {
      const sound = bytesOf(100 + n, 100 + n);
      this.files.set(hashOf(sound), sound);
      parts.push({ hash: hashOf(sound), bytes: sound.length });
    }
    const entry = { n, at, ms: this.pieceMs, parts };
    this.pieces.push(entry);
    return entry;
  }

  /** The content of the next head, unsigned: change it before `sign` to make a bad one. */
  content({ ended = false, window = 8 } = {}) {
    return {
      session: this.session,
      seq: this.seq + 1,
      previous: this.headId,
      pieceMs: this.pieceMs,
      ended,
      tracks: this.tracks,
      pieces: this.pieces.slice(-window),
    };
  }

  /** Signs `content` with the live's key (not recorded as sent: see `head`). */
  sign(content, secret = this.secret) {
    return signHead(secret, content, 1_700_000_000 + content.seq);
  }

  /** Signs `content` exactly as given (any field, any value), with the note's own tag: for heads that must be bad. */
  signRaw(content, tagged = content.session) {
    return JSON.stringify(
      finalizeEvent(
        {
          kind: 24401,
          created_at: 1_700_000_000,
          tags: [["d", tagged]],
          content: JSON.stringify(content),
        },
        this.secret,
      ),
    );
  }

  /** The next head as the creator would send it: signed, and now the head the one after names. */
  head(options) {
    const content = this.content(options);
    const text = this.sign(content);
    this.seq = content.seq;
    this.headId = JSON.parse(text).id;
    return text;
  }

  /** Closes a piece and sends its head. */
  next(options) {
    this.closePiece();
    return this.head(options);
  }
}

/**
 * A made-up network. `servers` maps a server's name to what it does: honest unless `lie(bytes, file)` returns other
 * bytes, or `down` is true. With `manual`, answers wait until `release()`, so a test can look at what is running.
 */
export function madeUpNetwork(live, servers = { a: {} }) {
  const net = {
    asked: [],
    running: 0,
    mostRunning: 0,
    pending: [],
    manual: false,
    servers,
    async fetchBytes({ host, file, signal }) {
      net.asked.push({ host, hash: file.hash });
      net.running += 1;
      net.mostRunning = Math.max(net.mostRunning, net.running);
      try {
        const answer = () => {
          const server = servers[host] ?? {};
          if (server.down) throw new Error("no answer");
          const held = live.files.get(file.hash);
          if (!held) throw new Error("not found");
          const data = held.slice();
          return server.lie ? server.lie(data, file) : data;
        };
        if (!net.manual) return answer();
        return await new Promise((resolve, reject) => {
          const entry = {
            file,
            host,
            resolve: () => resolve(answer()),
            reject,
          };
          net.pending.push(entry);
          signal.addEventListener(
            "abort",
            () => reject(new Error("called off")),
            { once: true },
          );
        });
      } finally {
        net.running -= 1;
      }
    },
    /** Answers every read waiting. */
    release() {
      const waiting = net.pending.splice(0);
      for (const entry of waiting) entry.resolve();
    },
  };
  return net;
}

/** Lets promises and zero-delay work run. */
export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** A clock the test moves. */
export function madeUpClock(start = 1_000_000) {
  const clock = {
    at: start,
    now: () => clock.at,
    tick: (ms) => (clock.at += ms),
  };
  return clock;
}

/** A retry wait that does not wait. */
export const noWait = () => Promise.resolve();
