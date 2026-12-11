// The head of a live: read strictly, checked against the live's key, and followed one head after another.
// Run with: node --experimental-strip-types --test src/storage/live-head.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import {
  checkNext,
  hasRoomAfter,
  LIVE_HEAD_KIND,
  MAX_HEAD_BYTES,
  MAX_LIVE_MS,
  MAX_WINDOW,
  newestOf,
  parseHead,
} from "./live-head.ts";
import { MAX_SEGMENTS } from "./video-list.ts";
import { MadeUpLive } from "./live-testing.mjs";

/** A live that has closed `pieces` pieces and sent a head for each; returns the live and the parsed heads. */
function running(pieces, options) {
  const live = new MadeUpLive(options);
  const heads = [];
  for (let i = 0; i < pieces; i++) {
    const text = live.next();
    const head = parseHead(text, live.key, live.session);
    assert.equal(typeof head, "object", `head ${i + 1} should read: ${head}`);
    heads.push(head);
  }
  return { live, heads };
}

/** Signs `content` (changed by `change`) with the live's own key and reads it back. */
function readChanged(live, change, options) {
  const content = { v: 1, ...structuredClone(live.content(options)) };
  change(content);
  return parseHead(live.signRaw(content), live.key, live.session);
}

test("a head the creator signed is read back whole", () => {
  const { live, heads } = running(3);
  const head = heads[2];
  assert.equal(head.session, live.session);
  assert.equal(head.seq, 3);
  assert.equal(head.previous, heads[1].id);
  assert.equal(heads[0].previous, null);
  assert.deepEqual(
    head.pieces.map((p) => p.n),
    [1, 2, 3],
  );
  assert.equal(newestOf(head).at, 2000);
  assert.equal(head.tracks[0].codec, "vp09.00.31.08");
  assert.equal(head.key, live.key);
});

test("a window holds at most eight pieces, the newest ones", () => {
  const { heads } = running(12);
  assert.equal(heads[11].pieces.length, MAX_WINDOW);
  assert.deepEqual(
    heads[11].pieces.map((p) => p.n),
    [5, 6, 7, 8, 9, 10, 11, 12],
  );
});

test("a head signed by another key, or changed after signing, is not signed", () => {
  const { live } = running(2);
  const text = live.next();
  const other = getPublicKey(generateSecretKey());
  assert.equal(parseHead(text, other, live.session), "not-signed");
  const event = JSON.parse(text);
  const content = JSON.parse(event.content);
  content.ended = true;
  event.content = JSON.stringify(content);
  assert.equal(
    parseHead(JSON.stringify(event), live.key, live.session),
    "not-signed",
  );
  // Right key named, signature from somebody else.
  const stranger = generateSecretKey();
  const forged = live.sign(live.content(), stranger);
  assert.equal(parseHead(forged, live.key, live.session), "not-signed");
});

test("a head for another live is refused", () => {
  const { live } = running(1);
  assert.equal(
    parseHead(live.next(), live.key, "someone-elses-live"),
    "wrong-session",
  );
});

test("what is not a head is unreadable, and never throws", () => {
  const { live } = running(1);
  const text = live.next();
  for (const bad of [
    "",
    "not json",
    "null",
    "[]",
    "{}",
    "x".repeat(MAX_HEAD_BYTES + 1),
    JSON.stringify({ ...JSON.parse(text), extra: 1 }),
    JSON.stringify({ ...JSON.parse(text), kind: LIVE_HEAD_KIND + 1 }),
    JSON.stringify({ ...JSON.parse(text), tags: [] }),
  ]) {
    const got = parseHead(bad, live.key, live.session);
    assert.ok(
      got === "unreadable" || got === "not-signed",
      `${bad.slice(0, 40)} gave ${JSON.stringify(got).slice(0, 40)}`,
    );
  }
  assert.equal(parseHead(42, live.key, live.session), "unreadable");
});

test("a head's tag must name the live its content names", () => {
  const { live } = running(1);
  const event = JSON.parse(live.next());
  assert.ok(event);
  // Signed with a tag that names another live than the content does.
  const content = { v: 1, ...live.content() };
  assert.equal(
    parseHead(
      live.signRaw(content, "another-live-9999"),
      live.key,
      live.session,
    ),
    "unreadable",
  );
  assert.equal(
    typeof parseHead(live.signRaw(content), live.key, live.session),
    "object",
  );
});

test("the content is read strictly: unknown fields, bad hashes, bad numbers", () => {
  const { live } = running(3);
  const cases = {
    "an unknown field": (c) => {
      c.surprise = true;
    },
    "an unknown field in a piece": (c) => {
      c.pieces[0].extra = 1;
    },
    "a short hash": (c) => {
      c.pieces[0].parts[0].hash = "abcd";
    },
    "an upper case hash": (c) => {
      c.pieces[0].parts[0].hash = c.pieces[0].parts[0].hash.toUpperCase();
    },
    "no bytes": (c) => {
      c.pieces[0].parts[0].bytes = 0;
    },
    "a huge piece": (c) => {
      c.pieces[0].parts[0].bytes = 5 * 1024 * 1024;
    },
    "a fractional length": (c) => {
      c.pieces[0].ms = 1000.5;
    },
    "a piece of no length": (c) => {
      c.pieces[0].ms = 0;
    },
    "a piece too long": (c) => {
      c.pieces[0].ms = 60_000;
    },
    "a bad codec": (c) => {
      c.tracks[0].codec = 'vp9"; bad';
    },
    "a wrong version": (c) => {
      c.v = 2;
    },
    "ended as text": (c) => {
      c.ended = "yes";
    },
    "no tracks": (c) => {
      c.tracks = [];
    },
    "three tracks": (c) => {
      c.tracks = [c.tracks[0], c.tracks[0], c.tracks[0]];
    },
    "a part count that is not the track count": (c) => {
      c.pieces[0].parts.push(c.pieces[0].parts[0]);
    },
    "a first head that names a head before it": (c) => {
      c.seq = 1;
      c.previous = "a".repeat(64);
    },
    "a later head that names none": (c) => {
      c.previous = null;
    },
    "no pieces": (c) => {
      c.pieces = [];
    },
    "a tiny picture": (c) => {
      c.tracks[0].width = 2;
    },
  };
  for (const [what, change] of Object.entries(cases)) {
    assert.equal(readChanged(live, change), "unreadable", what);
  }
});

test("a window with a gap, a repeat, a wrong order or a bent time line is refused", () => {
  const { live } = running(6);
  const cases = {
    "a gap in the numbers": (c) => {
      c.pieces.splice(2, 1);
    },
    "a repeated piece": (c) => {
      c.pieces.push(c.pieces.at(-1));
    },
    "pieces in the wrong order": (c) => {
      c.pieces.reverse();
    },
    "a piece that starts too late": (c) => {
      c.pieces[3].at += 1;
    },
    "a piece that starts too early": (c) => {
      c.pieces[3].at -= 1;
    },
    "a first piece that does not start at nothing": (c) => {
      c.pieces = c.pieces.slice(0, 1);
      c.pieces[0].n = 1;
      c.pieces[0].at = 40;
    },
    "nine pieces": (c) => {
      const last = c.pieces.at(-1);
      for (let i = 0; i < 4; i++) {
        c.pieces.push({
          n: last.n + 1 + i,
          at: last.at + last.ms * (1 + i),
          ms: last.ms,
          parts: last.parts,
        });
      }
    },
  };
  for (const [what, change] of Object.entries(cases)) {
    assert.equal(readChanged(live, change), "unreadable", what);
  }
});

test("a head that follows the one before it is accepted, one that skips a number is refused", () => {
  const { heads } = running(5);
  assert.equal(checkNext(null, heads[3], false), null);
  assert.equal(checkNext(heads[0], heads[1], false), null);
  assert.equal(checkNext(heads[1], heads[2], false), null);
  // Head 4 after head 2: the number skipped 3.
  assert.equal(checkNext(heads[1], heads[3], false), "skipped");
  assert.equal(checkNext(heads[0], heads[4], false), "skipped");
});

test("a head that names another head before it is refused as skipped", () => {
  const { live, heads } = running(3);
  const changed = readChanged(live, (c) => {
    c.seq = heads[2].seq + 1;
    c.previous = "b".repeat(64);
  });
  assert.equal(checkNext(heads[2], changed, false), "skipped");
});

test("an old or repeated head is refused", () => {
  const { heads } = running(3);
  assert.equal(checkNext(heads[2], heads[1], false), "old");
  assert.equal(checkNext(heads[2], heads[2], false), "old");
  assert.equal(checkNext(heads[2], heads[0], true), "old");
});

test("a head that adds two pieces at once is refused, unless the stream is fresh", () => {
  const live = new MadeUpLive();
  live.closePiece();
  const first = parseHead(live.head(), live.key, live.session);
  live.closePiece();
  live.closePiece();
  const jumped = parseHead(live.head(), live.key, live.session);
  assert.equal(jumped.seq, first.seq + 1);
  assert.equal(checkNext(first, jumped, false), "jumped");
  assert.equal(checkNext(first, jumped, true), null);
});

test("a head cannot change the tracks, the piece length or a piece an earlier head named", () => {
  const { live, heads } = running(4);
  const prev = heads[3];
  const next = (change) =>
    readChanged(live, (c) => {
      c.seq = prev.seq + 1;
      c.previous = prev.id;
      c.pieces.push({ n: 5, at: 4000, ms: 1000, parts: c.pieces[0].parts });
      change(c);
    });
  assert.equal(
    checkNext(
      prev,
      next(() => {}),
      false,
    ),
    null,
  );
  assert.equal(
    checkNext(
      prev,
      next((c) => {
        c.tracks[0].codec = "avc1.640028";
      }),
      false,
    ),
    "changed",
  );
  assert.equal(
    checkNext(
      prev,
      next((c) => {
        c.tracks[0].init.hash = "c".repeat(64);
      }),
      false,
    ),
    "changed",
  );
  assert.equal(
    checkNext(
      prev,
      next((c) => {
        c.pieceMs = 2000;
      }),
      false,
    ),
    "changed",
  );
  assert.equal(
    checkNext(
      prev,
      next((c) => {
        c.pieces[1].parts[0].hash = "d".repeat(64);
      }),
      false,
    ),
    "changed",
  );
  assert.equal(
    checkNext(
      prev,
      next((c) => {
        c.pieces[1].parts[0].bytes += 1;
      }),
      false,
    ),
    "changed",
  );
});

test("a fresh stream may jump ahead but never back", () => {
  const { live, heads } = running(20);
  assert.equal(checkNext(heads[3], heads[19], true), null);
  assert.equal(checkNext(heads[19], heads[3], true), "old");
  // Same seq, different head: never newer.
  const twin = readChanged(live, (c) => {
    c.seq = heads[19].seq;
    c.previous = heads[18].id;
  });
  assert.equal(checkNext(heads[19], twin, true), "old");
});

test("a fresh stream's head with a higher number but older pieces is refused: time only goes forward", () => {
  const { live, heads } = running(20);
  const replay = readChanged(live, (c) => {
    c.seq = heads[19].seq + 5;
    c.pieces = live.pieces.slice(5, 10);
  });
  assert.equal(checkNext(heads[19], replay, true), "changed");
});

test("nothing follows the end", () => {
  const live = new MadeUpLive();
  live.closePiece();
  const first = parseHead(live.head(), live.key, live.session);
  const ended = parseHead(live.head({ ended: true }), live.key, live.session);
  assert.equal(ended.ended, true);
  assert.equal(checkNext(first, ended, false), null);
  live.closePiece();
  const after = parseHead(live.head(), live.key, live.session);
  assert.equal(checkNext(ended, after, false), "after-end");
  assert.equal(checkNext(ended, after, true), "after-end");
});

test("a head with a sound track reads, and its tracks are kept in order", () => {
  const { heads } = running(2, { sound: true });
  assert.deepEqual(
    heads[1].tracks.map((t) => t.kind),
    ["picture", "sound"],
  );
  assert.equal(heads[1].pieces[0].parts.length, 2);
});

/** A head whose window is exactly `pieces` (each given as n, at, ms), signed by the live's own key: only one rule can refuse it. */
function withWindow(live, pieces) {
  return readChanged(live, (c) => {
    const parts = c.pieces[0].parts;
    c.pieces = pieces.map(([n, at, ms]) => ({ n, at, ms, parts }));
  });
}

test("each number in a window has its own rule: a gap in the numbers with a straight time line, a start before or after what pieces allow, a piece that ends past the longest live", () => {
  const { live } = running(3);
  const last = MAX_SEGMENTS;
  const cases = {
    // The times are end to end: only the numbering is wrong.
    "numbers 3 and 5 with a straight time line": [
      [3, 2000, 1000],
      [5, 3000, 1000],
    ],
    "piece 10 starting before ten pieces of the shortest length would put it": [
      [10, 1000, 1000],
    ],
    "piece 2 starting after two pieces of the longest length would put it": [
      [2, 10_001, 1000],
    ],
    "piece 1 not starting at nothing": [[1, 40, 1000]],
    "the last piece ending after the longest live": [
      [last, (last - 1) * 1000, 2000],
    ],
    "a start before nothing": [[1, -1, 1000]],
    "a start past the longest live": [[last, MAX_LIVE_MS + 1, 1000]],
    "a piece of no length": [[1, 0, 0]],
    "a piece too long": [[1, 0, 10_001]],
    "piece 0": [[0, 0, 1000]],
    "a piece past the most a live holds": [[last + 1, 0, 1000]],
  };
  for (const [what, pieces] of Object.entries(cases)) {
    assert.equal(withWindow(live, pieces), "unreadable", what);
  }
  // The same builder gives a head that reads, so the cases above fail for their own reason.
  assert.equal(typeof withWindow(live, [[1, 0, 1000]]), "object");
  assert.equal(
    typeof withWindow(live, [[last, (last - 1) * 1000, 1000]]),
    "object",
    "the last piece a live can hold is still named",
  );
});

test("a head number must be one the live can have", () => {
  const { live } = running(3);
  const named = "a".repeat(64);
  for (const seq of [0, MAX_LIVE_MS + 1, 1.5, -1]) {
    assert.equal(
      readChanged(live, (c) => {
        c.seq = seq;
        c.previous = named;
      }),
      "unreadable",
      `seq ${seq}`,
    );
  }
});

test("a note longer than the most a head may be is refused even when what it holds is a good head", () => {
  const { live } = running(2);
  const text = live.next();
  assert.equal(typeof parseHead(text, live.key, live.session), "object");
  // Blank space after the note changes nothing about what it says or how it was signed: only its length.
  const padded = text + " ".repeat(MAX_HEAD_BYTES);
  assert.ok(padded.length > MAX_HEAD_BYTES);
  assert.equal(parseHead(padded, live.key, live.session), "unreadable");
  const exact = text + " ".repeat(MAX_HEAD_BYTES - text.length);
  assert.equal(exact.length, MAX_HEAD_BYTES);
  assert.equal(typeof parseHead(exact, live.key, live.session), "object");
});

test("a live has room for two more pieces of its length until it is near the most pieces or the most time", () => {
  const one = (n, at = (n - 1) * 1000, ms = 1000) => ({ n, at, ms });
  assert.equal(hasRoomAfter(one(1)), true);
  assert.equal(hasRoomAfter(one(MAX_SEGMENTS - 3)), true);
  assert.equal(hasRoomAfter(one(MAX_SEGMENTS - 2)), true);
  assert.equal(hasRoomAfter(one(MAX_SEGMENTS - 1)), false);
  assert.equal(hasRoomAfter(one(MAX_SEGMENTS)), false);
  // Short pieces use the count up sooner than the time.
  assert.equal(hasRoomAfter({ n: MAX_SEGMENTS - 1, at: 1000, ms: 500 }), false);
  assert.equal(hasRoomAfter({ n: MAX_SEGMENTS - 2, at: 1000, ms: 500 }), true);
  // Longer pieces use the time up sooner than the count.
  assert.equal(hasRoomAfter({ n: 10, at: MAX_LIVE_MS - 6000, ms: 2000 }), true);
  assert.equal(
    hasRoomAfter({ n: 10, at: MAX_LIVE_MS - 5999, ms: 2000 }),
    false,
  );
});
