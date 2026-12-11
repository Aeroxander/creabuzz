// Chat beside a live: the strict reader, the hold-until-the-picture queue, the sender's limits.
// Run with: node --experimental-strip-types --test src/storage/live-chat.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  CHAT_KIND,
  CREATOR_AHEAD_MS,
  chatTemplate,
  DEFAULT_SEND_LIMITS,
  GONE_MAX,
  HELD_MAX,
  HELD_PER_SENDER,
  LiveChat,
  MAX_CHAT_CHARS,
  parseChatEvent,
  SEEN_MAX,
  SendLimiter,
  SHOWN_MAX,
  SHOWN_PER_SENDER,
  streamMsFor,
} from "./live-chat.ts";
import { MAX_LIVE_MS } from "./live-head.ts";

const ROOM = "11111111-2222-3333-4444-555555555555";
const OTHER_ROOM = "99999999-2222-3333-4444-555555555555";
const SESSION = "live-abcdef012345";
const PERSON = "a".repeat(64);
/** The n-th of many different senders (a room has many people; one person cannot stand in for a crowd). */
const sender = (n) => n.toString(16).padStart(4, "0").repeat(16);

let counter = 0;
function id() {
  counter += 1;
  return counter.toString(16).padStart(64, "0");
}

/** A room message as the server hands it over; `at` is the live tag's stream time (a string or a number). */
function message({
  at = 1000,
  text = "hello",
  session = SESSION,
  room = ROOM,
  createdAt = 1_800_000_000,
  tags,
  kind = CHAT_KIND,
  who = PERSON,
  eventId = id(),
} = {}) {
  return {
    id: eventId,
    pubkey: who,
    kind,
    created_at: createdAt,
    content: text,
    sig: "0".repeat(128),
    tags: tags ?? [
      ["h", room],
      ["live", session, String(at)],
    ],
  };
}

const viewer = () =>
  new LiveChat({ session: SESSION, room: ROOM, mode: "viewer" });
const creator = () =>
  new LiveChat({ session: SESSION, room: ROOM, mode: "creator" });
const texts = (chat) => chat.messages().map((m) => m.text);

test("a message with one live tag is read: its stream time, its words trimmed", () => {
  const parsed = parseChatEvent(
    message({ at: 12_345, text: "  hi there \n" }),
    ROOM,
    SESSION,
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.message.at, 12_345);
  assert.equal(parsed.message.text, "hi there");
});

test("the stream time is one spelling of one whole number inside a live", () => {
  for (const bad of [
    "",
    "-1",
    "01",
    "1.5",
    "1e3",
    " 5",
    "5 ",
    "0x10",
    "1000000000",
    String(MAX_LIVE_MS + 1),
    "NaN",
  ]) {
    assert.deepEqual(
      parseChatEvent(message({ at: bad }), ROOM, SESSION),
      { ok: false, why: "unreadable" },
      `"${bad}"`,
    );
  }
  assert.equal(parseChatEvent(message({ at: 0 }), ROOM, SESSION).ok, true);
  assert.equal(
    parseChatEvent(message({ at: MAX_LIVE_MS }), ROOM, SESSION).ok,
    true,
  );
});

test("a message for another live, an ordinary room message and another room are named as such", () => {
  assert.equal(
    parseChatEvent(message({ session: "live-0000ffff0000" }), ROOM, SESSION)
      .why,
    "other-session",
  );
  assert.equal(
    parseChatEvent(message({ tags: [["h", ROOM]] }), ROOM, SESSION).why,
    "untagged",
  );
  assert.equal(
    parseChatEvent(message({ room: OTHER_ROOM }), ROOM, SESSION).why,
    "other-room",
  );
});

test("a live tag that is not exactly one tag of three well formed strings is unreadable", () => {
  const h = ["h", ROOM];
  const cases = [
    [h, ["live", SESSION]],
    [h, ["live", SESSION, "5", "extra"]],
    [h, ["live", SESSION, 5]],
    [h, ["live", 5, "5"]],
    [h, ["live", 12345678, "5"]],
    [h, ["live", "NOT A SESSION", "5"]],
    [h, ["live", SESSION, "5"], ["live", SESSION, "6"]],
    [h, ["live", SESSION, "5"], ["live", "live-0000ffff0000", "6"]],
    [["live", SESSION, "5"]],
    [h, ["h", ROOM], ["live", SESSION, "5"]],
    [h, "live"],
  ];
  for (const tags of cases) {
    assert.deepEqual(
      parseChatEvent(message({ tags }), ROOM, SESSION),
      { ok: false, why: "unreadable" },
      JSON.stringify(tags),
    );
  }
});

test("a room tag that is not a room's name is unreadable, not just another room", () => {
  for (const bad of [
    "not-a-room",
    "",
    "AAAAAAAA-2222-3333-4444-555555555555",
    `${ROOM}0`,
  ]) {
    assert.deepEqual(
      parseChatEvent(
        message({
          tags: [
            ["h", bad],
            ["live", SESSION, "5"],
          ],
        }),
        ROOM,
        SESSION,
      ),
      { ok: false, why: "unreadable" },
      bad,
    );
  }
});

test("only a well formed room message of the room's kind is read", () => {
  assert.equal(parseChatEvent(message({ kind: 7 }), ROOM, SESSION).ok, false);
  assert.equal(
    parseChatEvent(message({ eventId: "short" }), ROOM, SESSION).ok,
    false,
  );
  assert.equal(
    parseChatEvent(message({ who: "Z".repeat(64) }), ROOM, SESSION).ok,
    false,
  );
  assert.equal(
    parseChatEvent(message({ createdAt: -1 }), ROOM, SESSION).ok,
    false,
  );
  assert.equal(
    parseChatEvent(message({ createdAt: 1.5 }), ROOM, SESSION).ok,
    false,
  );
  assert.equal(parseChatEvent(message({ text: 5 }), ROOM, SESSION).ok, false);
  for (const junk of [null, undefined, 5, "x", [], [message()]]) {
    assert.equal(parseChatEvent(junk, ROOM, SESSION).ok, false);
  }
  const many = Array.from({ length: 40 }, (_, i) => ["t", String(i)]);
  assert.equal(
    parseChatEvent(
      message({ tags: [["h", ROOM], ["live", SESSION, "5"], ...many] }),
      ROOM,
      SESSION,
    ).ok,
    false,
  );
});

test("words: not empty, and at most the limit counted in characters, not code units", () => {
  assert.equal(
    parseChatEvent(message({ text: "   \n " }), ROOM, SESSION).ok,
    false,
  );
  assert.equal(
    parseChatEvent(message({ text: "a".repeat(MAX_CHAT_CHARS) }), ROOM, SESSION)
      .ok,
    true,
  );
  assert.equal(
    parseChatEvent(
      message({ text: "a".repeat(MAX_CHAT_CHARS + 1) }),
      ROOM,
      SESSION,
    ).why,
    "too-long",
  );
  // 500 letters outside the basic plane are 1000 code units but 500 characters: allowed. 501 are not.
  assert.equal(
    parseChatEvent(
      message({ text: "\u{1F600}".repeat(MAX_CHAT_CHARS) }),
      ROOM,
      SESSION,
    ).ok,
    true,
  );
  assert.equal(
    parseChatEvent(
      message({ text: "\u{1F600}".repeat(MAX_CHAT_CHARS + 1) }),
      ROOM,
      SESSION,
    ).why,
    "too-long",
  );
  // A huge text is refused without being walked.
  assert.equal(
    parseChatEvent(message({ text: "a".repeat(5_000_000) }), ROOM, SESSION).why,
    "too-long",
  );
});

test("a viewer's message is held until the play head reaches its stream time, then shown, in stream order", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 12_000 });
  assert.equal(chat.offer(message({ at: 14_000, text: "later" })), "held");
  assert.equal(chat.offer(message({ at: 11_000, text: "soon" })), "held");
  assert.equal(chat.offer(message({ at: 9_000, text: "already" })), "shown");
  assert.deepEqual(texts(chat), ["already"]);
  chat.tick({ playheadMs: 10_999, edgeMs: 13_000 });
  assert.deepEqual(texts(chat), ["already"]);
  chat.tick({ playheadMs: 11_000, edgeMs: 13_000 });
  assert.deepEqual(texts(chat), ["already", "soon"]);
  chat.tick({ playheadMs: 20_000, edgeMs: 21_000 });
  assert.deepEqual(texts(chat), ["already", "soon", "later"]);
  assert.equal(chat.counts().held, 0);
});

test("a viewer with no picture yet shows nothing, however old the messages are", () => {
  const chat = viewer();
  assert.equal(chat.offer(message({ at: 0, text: "first" })), "held");
  chat.tick({ playheadMs: null, edgeMs: 5_000 });
  assert.deepEqual(texts(chat), []);
  chat.tick({ playheadMs: 0, edgeMs: 5_000 });
  assert.deepEqual(texts(chat), ["first"]);
});

test("a paused viewer's chat does not run ahead: the play head stands still, so nothing more is shown", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 30_000, edgeMs: 40_000 });
  for (let i = 1; i <= 10; i++)
    chat.offer(message({ at: 30_000 + i * 1000, text: `m${i}` }));
  // The edge keeps moving for ten seconds while the picture is paused at 30 s.
  for (let edge = 41_000; edge <= 50_000; edge += 1000)
    chat.tick({ playheadMs: 30_000, edgeMs: edge });
  assert.deepEqual(texts(chat), []);
  assert.equal(chat.counts().held, 10);
  // The picture resumes: chat catches up with it, one second at a time, never past it.
  chat.tick({ playheadMs: 33_500, edgeMs: 50_000 });
  assert.deepEqual(texts(chat), ["m1", "m2", "m3"]);
});

test("back to live releases what was held: the play head jumps past it", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 30_000, edgeMs: 60_000 });
  for (let i = 1; i <= 5; i++)
    chat.offer(message({ at: 30_000 + i * 5000, text: `m${i}` }));
  assert.equal(chat.counts().held, 5);
  chat.tick({ playheadMs: 58_000, edgeMs: 60_000 });
  assert.deepEqual(texts(chat), ["m1", "m2", "m3", "m4", "m5"]);
});

test("a late joiner sees what the play head has passed, no more than the recent history, and holds the rest", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 3_000_000, edgeMs: 3_002_000 });
  // The room's history: a long chat from before they joined, and a little from just ahead of their picture.
  const history = [];
  for (let i = 0; i < SHOWN_MAX + 50; i++)
    history.push(
      message({ at: i * 1000, text: `old${i}`, who: sender(i % 10) }),
    );
  for (let i = 0; i < 3; i++)
    history.push(
      message({ at: 3_001_000 + i * 500, text: `ahead${i}`, who: sender(i) }),
    );
  // MAX_LIVE_MS bounds a tag, so the long history sits well inside it.
  for (const event of history) chat.offer(event);
  const shown = texts(chat);
  assert.equal(shown.length, SHOWN_MAX);
  assert.equal(shown[0], "old50");
  assert.equal(shown.at(-1), "old149");
  assert.ok(!shown.some((t) => t.startsWith("ahead")));
  assert.equal(chat.counts().held, 3);
  assert.equal(chat.counts().aged, 50);
});

test("what arrives twice (history and the live subscription overlap) is taken once", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 10_000 });
  const event = message({ at: 5000 });
  assert.equal(chat.offer(event), "shown");
  assert.equal(chat.offer(event), "repeat");
  assert.equal(chat.messages().length, 1);
  const later = message({ at: 30_000 });
  assert.equal(chat.offer(later), "held");
  assert.equal(chat.offer(later), "repeat");
  assert.equal(chat.counts().held, 1);
});

test("messages for another live, ordinary room messages and unreadable ones are dropped and counted, never shown", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 10_000 });
  chat.offer(message({ session: "live-0000ffff0000", at: 1000 }));
  chat.offer(message({ session: "live-0000ffff0000", at: 2000 }));
  chat.offer(message({ tags: [["h", ROOM]] }));
  chat.offer(message({ at: "nope" }));
  chat.offer(message({ text: "x".repeat(MAX_CHAT_CHARS + 1) }));
  chat.offer(message({ room: OTHER_ROOM }));
  const { dropped } = chat.counts();
  assert.equal(dropped["other-session"], 2);
  assert.equal(dropped.untagged, 1);
  assert.equal(dropped.unreadable, 1);
  assert.equal(dropped["too-long"], 1);
  assert.equal(dropped["other-room"], 1);
  assert.deepEqual(texts(chat), []);
  assert.equal(chat.counts().held, 0);
});

test("a message stamped far past the picture is held, not dropped: it shows when the play head gets there", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 12_000 });
  assert.equal(chat.offer(message({ at: 500_000, text: "far" })), "held");
  chat.tick({ playheadMs: 11_000, edgeMs: 13_000 });
  assert.deepEqual(texts(chat), []);
  assert.equal(chat.counts().held, 1);
  chat.tick({ playheadMs: 500_000, edgeMs: 500_000 });
  assert.deepEqual(texts(chat), ["far"]);
});

test("a viewer whose newest picture is behind is not punished for it: a message past the old edge shows once the picture gets there, even if it arrives again", () => {
  // After a phone unlock or a reconnect the room's history can arrive before the newest head is known.
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 20_000 });
  const late = message({ at: 60_000, text: "from the creator" });
  assert.equal(chat.offer(late), "held");
  // The head catches up and the room's history is sent again after a resubscribe.
  chat.tick({ playheadMs: 55_000, edgeMs: 70_000 });
  assert.equal(chat.offer(late), "repeat");
  assert.deepEqual(texts(chat), []);
  chat.tick({ playheadMs: 60_000, edgeMs: 70_000 });
  assert.deepEqual(texts(chat), ["from the creator"]);
  assert.equal(chat.counts().held, 0);
});

test("the held queue is bounded: past the limit the message farthest in the future goes, and is counted", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 0, edgeMs: 10_000_000 });
  for (let i = 0; i < HELD_MAX + 7; i++)
    chat.offer(message({ at: 1000 + i, text: `m${i}`, who: sender(i) }));
  const counts = chat.counts();
  assert.equal(counts.held, HELD_MAX);
  assert.equal(counts.dropped.overflow, 7);
  chat.tick({ playheadMs: 10_000_000, edgeMs: 10_000_000 });
  // The last seven (the farthest ahead) are the ones lost; of the rest, the list shows the newest.
  assert.equal(texts(chat).length, SHOWN_MAX);
  assert.equal(texts(chat)[0], `m${HELD_MAX - SHOWN_MAX}`);
  assert.equal(texts(chat).at(-1), `m${HELD_MAX - 1}`);
});

test("a full held queue does not turn away a message that is due: the play head's own messages show, and what is let go is the farthest ahead", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 100_000, edgeMs: 100_000 });
  // Held is full of messages for later moments.
  for (let i = 0; i < HELD_MAX; i++)
    chat.offer(message({ at: 129_000, text: `future${i}`, who: sender(i) }));
  assert.equal(chat.counts().held, HELD_MAX);
  // One behind the play head shows at once, and is reported as shown.
  assert.equal(chat.offer(message({ at: 99_000, text: "due" })), "shown");
  assert.deepEqual(texts(chat), ["due"]);
  assert.equal(chat.counts().dropped.overflow, 0);
  // One for a moment nearer than the held ones takes the place of the farthest, and the farthest goes.
  assert.equal(
    chat.offer(message({ at: 101_000, text: "near", who: sender(999) })),
    "held",
  );
  assert.equal(chat.counts().dropped.overflow, 1);
  // One that is itself the farthest is the one let go, and is reported as dropped, not as shown.
  assert.equal(
    chat.offer(message({ at: 129_500, text: "farther", who: sender(998) })),
    "dropped",
  );
  assert.equal(chat.counts().dropped.overflow, 2);
  assert.equal(chat.counts().held, HELD_MAX);
  chat.tick({ playheadMs: 101_000, edgeMs: 101_000 });
  assert.deepEqual(texts(chat), ["due", "near"]);
});

test("a message let go for lack of room is forgotten, so a later copy is judged again", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 0, edgeMs: 0 });
  for (let i = 0; i < HELD_MAX; i++)
    chat.offer(message({ at: 50_000 + i, who: sender(i) }));
  const far = message({ at: 90_000, text: "far" });
  assert.equal(chat.offer(far), "dropped");
  // Later the queue has room (the picture moved on and released some), and the room's history is sent again.
  chat.tick({ playheadMs: 60_000, edgeMs: 60_000 });
  assert.equal(chat.offer(far), "held");
  chat.tick({ playheadMs: 90_000, edgeMs: 90_000 });
  assert.ok(texts(chat).includes("far"));
});

test("one sender cannot fill the queue: past their share their farthest-ahead messages go, and others stay", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 100_000, edgeMs: 100_000 });
  const noisy = sender(7);
  for (let i = 0; i < 300; i++)
    chat.offer(message({ at: 129_000, text: `spam${i}`, who: noisy }));
  assert.equal(chat.counts().held, HELD_PER_SENDER);
  assert.equal(chat.counts().dropped.overflow, 300 - HELD_PER_SENDER);
  // Honest messages are neither held out nor pushed out.
  for (let i = 0; i < 20; i++)
    chat.offer(
      message({ at: 102_000 + i, text: `honest${i}`, who: sender(100 + i) }),
    );
  assert.equal(chat.counts().held, HELD_PER_SENDER + 20);
  chat.tick({ playheadMs: 103_000, edgeMs: 103_000 });
  assert.equal(texts(chat).length, 20);
  assert.ok(texts(chat).every((t) => t.startsWith("honest")));
  chat.tick({ playheadMs: 130_000, edgeMs: 130_000 });
  assert.equal(
    texts(chat).filter((t) => t.startsWith("spam")).length,
    HELD_PER_SENDER,
  );
});

test("when one sender is over their share it is their farthest-ahead message that goes, not the one due next", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 0, edgeMs: 100_000 });
  for (let i = 0; i < HELD_PER_SENDER + 1; i++)
    chat.offer(
      message({ at: 10_000 + i * 1000, text: `m${i}`, who: sender(5) }),
    );
  assert.equal(chat.counts().held, HELD_PER_SENDER);
  chat.tick({ playheadMs: 100_000, edgeMs: 100_000 });
  assert.deepEqual(
    texts(chat),
    Array.from({ length: HELD_PER_SENDER }, (_, i) => `m${i}`),
  );
});

test("one sender cannot crowd the list either: past their share their oldest scroll off, and others stay", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 1_000_000, edgeMs: 1_000_000 });
  for (let i = 0; i < 10; i++)
    chat.offer(
      message({ at: 1000 + i, text: `honest${i}`, who: sender(100 + i) }),
    );
  const noisy = sender(7);
  for (let i = 0; i < 300; i++)
    chat.offer(message({ at: 500_000 + i, text: `spam${i}`, who: noisy }));
  const shown = texts(chat);
  assert.equal(
    shown.filter((t) => t.startsWith("spam")).length,
    SHOWN_PER_SENDER,
  );
  assert.equal(shown.filter((t) => t.startsWith("honest")).length, 10);
  assert.equal(shown.at(-1), "spam299");
  assert.equal(chat.counts().aged, 300 - SHOWN_PER_SENDER);
});

test("the list that is shown is bounded: the newest by stream time stay", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 1_000_000, edgeMs: 1_000_000 });
  for (let i = 0; i < SHOWN_MAX + 5; i++)
    chat.offer(message({ at: i * 100, text: `m${i}`, who: sender(i) }));
  assert.equal(chat.messages().length, SHOWN_MAX);
  assert.equal(texts(chat)[0], "m5");
  assert.equal(chat.counts().aged, 5);
});

test("messages typed at the same moment keep a steady order", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 9_000, edgeMs: 9_000 });
  chat.offer(message({ at: 5000, text: "second", createdAt: 1_800_000_002 }));
  chat.offer(message({ at: 5000, text: "first", createdAt: 1_800_000_001 }));
  chat.offer(message({ at: 4000, text: "zero", createdAt: 1_800_000_009 }));
  assert.deepEqual(texts(chat), ["zero", "first", "second"]);
});

test("the creator sees what viewers typed at once, whatever their stream time behind the edge, but not another live's", () => {
  const chat = creator();
  chat.tick({ playheadMs: null, edgeMs: 20_000 });
  assert.equal(
    chat.offer(message({ at: 3_000, text: "from a viewer" })),
    "shown",
  );
  assert.equal(
    chat.offer(message({ at: 20_000 + CREATOR_AHEAD_MS, text: "at the edge" })),
    "shown",
  );
  assert.equal(
    chat.offer(message({ session: "live-0000ffff0000" })),
    "dropped",
  );
  assert.deepEqual(texts(chat), ["from a viewer", "at the edge"]);
  assert.equal(chat.counts().dropped["other-session"], 1);
});

test("the creator's own clock is exact: a message stamped past the edge waits for it, and does not push out real ones", () => {
  const chat = creator();
  chat.tick({ playheadMs: null, edgeMs: 20_000 });
  const spam = sender(7);
  for (let i = 0; i < 300; i++)
    chat.offer(message({ at: 20_000 + 29_000, text: `spam${i}`, who: spam }));
  assert.equal(
    chat.offer(message({ at: 19_000, text: "real", who: sender(1) })),
    "shown",
  );
  assert.deepEqual(texts(chat), ["real"]);
  assert.equal(chat.counts().held, HELD_PER_SENDER);
  // The edge reaches them: they show then (a sender's own share still holds).
  chat.tick({ playheadMs: null, edgeMs: 50_000 });
  assert.equal(texts(chat).length, 1 + HELD_PER_SENDER);
  // A message just past the allowance waits, one inside it does not.
  assert.equal(
    chat.offer(message({ at: 50_000 + CREATOR_AHEAD_MS + 1, who: sender(2) })),
    "held",
  );
  assert.equal(
    chat.offer(message({ at: 50_000 + CREATOR_AHEAD_MS, who: sender(3) })),
    "shown",
  );
});

test("a creator flood just inside the allowance cannot push the real messages off the list", () => {
  const chat = creator();
  chat.tick({ playheadMs: null, edgeMs: 20_000 });
  for (let i = 0; i < 10; i++)
    chat.offer(
      message({ at: 5_000 + i, text: `real${i}`, who: sender(100 + i) }),
    );
  for (let i = 0; i < 300; i++)
    chat.offer(message({ at: 22_000, text: `spam${i}`, who: sender(7) }));
  const shown = texts(chat);
  assert.equal(shown.filter((t) => t.startsWith("real")).length, 10);
  assert.equal(
    shown.filter((t) => t.startsWith("spam")).length,
    SHOWN_PER_SENDER,
  );
});

test("a message a moderator removed leaves wherever it is, and does not come back when it arrives again", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 20_000 });
  const shown = message({ at: 5000, text: "shown" });
  const held = message({ at: 15_000, text: "held" });
  const kept = message({ at: 6000, text: "kept" });
  chat.offer(shown);
  chat.offer(held);
  chat.offer(kept);
  assert.equal(chat.remove([shown.id, held.id]), 2);
  assert.deepEqual(texts(chat), ["kept"]);
  assert.equal(chat.counts().held, 0);
  // It arrives again (the history is read again after a reconnect): still gone.
  assert.equal(chat.offer(held), "repeat");
  // A removal that comes before the message does: the message is dropped when it comes.
  const early = message({ at: 1000, text: "early" });
  chat.remove([early.id]);
  assert.equal(chat.offer(early), "dropped");
  assert.equal(chat.counts().dropped.removed, 3);
  chat.tick({ playheadMs: 30_000, edgeMs: 30_000 });
  assert.deepEqual(texts(chat), ["kept"]);
});

test("what is remembered is bounded: ids seen and ids removed", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 1_000_000, edgeMs: 1_000_000 });
  const first = message({ at: 1 });
  chat.offer(first);
  for (let i = 0; i < SEEN_MAX; i++)
    chat.offer(message({ at: 2 + i, who: sender(i) }));
  // The first id was forgotten to make room, so the same message arriving again is taken (it is shown once more).
  assert.equal(chat.offer(first), "shown");

  const victim = message({ at: 7 });
  chat.remove([victim.id]);
  for (let i = 0; i < GONE_MAX; i++) chat.remove([id()]);
  // The victim's removal has been forgotten: a message of that id arriving now is no longer dropped.
  assert.notEqual(chat.offer(victim), "dropped");
});

test("typing: the stream time is the play head for a viewer, the edge for the creator, and none before there is a picture", () => {
  assert.equal(
    streamMsFor({ playheadMs: 4_321.9, edgeMs: 9_000 }, "viewer"),
    4_321,
  );
  assert.equal(
    streamMsFor({ playheadMs: 4_321, edgeMs: 9_999.5 }, "creator"),
    9_999,
  );
  assert.equal(
    streamMsFor({ playheadMs: null, edgeMs: 9_000 }, "viewer"),
    null,
  );
  assert.equal(streamMsFor({ playheadMs: 5, edgeMs: null }, "creator"), null);
  assert.equal(streamMsFor({ playheadMs: -5, edgeMs: 1 }, "viewer"), 0);
  assert.equal(
    streamMsFor({ playheadMs: MAX_LIVE_MS * 2, edgeMs: 1 }, "viewer"),
    MAX_LIVE_MS,
  );
  assert.equal(
    streamMsFor({ playheadMs: Number.NaN, edgeMs: 1 }, "viewer"),
    null,
  );
});

test("the record to sign carries the room and the live tag, and what no reader would accept is not made", () => {
  const made = chatTemplate({
    room: ROOM,
    session: SESSION,
    atMs: 12_000,
    text: " hi ",
  });
  assert.deepEqual(made, {
    kind: CHAT_KIND,
    tags: [
      ["h", ROOM],
      ["live", SESSION, "12000"],
    ],
    content: "hi",
  });
  // What is made is what the reader reads.
  const read = parseChatEvent(
    { ...made, id: id(), pubkey: PERSON, created_at: 1, sig: "" },
    ROOM,
    SESSION,
  );
  assert.equal(read.ok, true);
  assert.equal(read.message.at, 12_000);
  for (const bad of [
    { room: "nope" },
    { session: "No" },
    { atMs: -1 },
    { atMs: 1.5 },
    { atMs: MAX_LIVE_MS + 1 },
    { text: "  " },
    { text: "a".repeat(MAX_CHAT_CHARS + 1) },
  ]) {
    assert.throws(
      () =>
        chatTemplate({
          room: ROOM,
          session: SESSION,
          atMs: 1,
          text: "x",
          ...bad,
        }),
      JSON.stringify(bad),
    );
  }
});

test("the sender: empty and long are refused for good, a second message too soon waits, a burst waits for its window", () => {
  const limiter = new SendLimiter();
  assert.deepEqual(limiter.check("   ", 0), {
    ok: false,
    why: "empty",
    waitMs: 0,
  });
  assert.deepEqual(limiter.check("a".repeat(MAX_CHAT_CHARS + 1), 0), {
    ok: false,
    why: "too-long",
    waitMs: 0,
  });
  assert.deepEqual(limiter.check(" one ", 0), { ok: true, text: "one" });
  const soon = limiter.check("two", 400);
  assert.deepEqual(soon, {
    ok: false,
    why: "too-fast",
    waitMs: DEFAULT_SEND_LIMITS.gapMs - 400,
  });
  assert.equal(limiter.check("two", 1000).ok, true);
  // A refused message is not counted: waiting out its time is enough.
  for (let i = 2; i < DEFAULT_SEND_LIMITS.burst; i++) {
    assert.equal(limiter.check(`m${i}`, 1000 * i).ok, true, `m${i}`);
  }
  // Six sent, spaced a second apart: the seventh, a full gap after the sixth, is still held by the window.
  const burst = limiter.check("seventh", 1000 * DEFAULT_SEND_LIMITS.burst);
  assert.equal(burst.ok, false);
  assert.equal(burst.why, "too-fast");
  assert.equal(
    burst.waitMs,
    DEFAULT_SEND_LIMITS.windowMs - 1000 * DEFAULT_SEND_LIMITS.burst,
  );
  assert.equal(
    limiter.check("seventh", DEFAULT_SEND_LIMITS.windowMs + 1).ok,
    true,
  );
});

test("the sender's memory is bounded by its burst", () => {
  const limiter = new SendLimiter({ gapMs: 0, burst: 3, windowMs: 1000 });
  for (let t = 0; t < 10_000; t += 400) limiter.check("x", t);
  // Reaches into the private list only through behaviour: after a long quiet, the full burst is allowed again.
  let ok = 0;
  for (let i = 0; i < 5; i++) if (limiter.check("y", 100_000).ok) ok++;
  assert.equal(ok, 3);
  // What it remembers is what the window and the burst need, not every message it ever saw.
  assert.ok(limiter.sent.length <= 3, String(limiter.sent.length));
});

const deletion = (who, target) => ({
  id: id(),
  pubkey: who,
  kind: 5,
  created_at: 1,
  content: "",
  tags: [
    ["h", ROOM],
    ["e", target],
  ],
});
const deleted = (chat, event) =>
  chat.noteDeletion(
    event.pubkey,
    event.tags.filter((t) => t[0] === "e").map((t) => t[1]),
  );

test("a message its own author deleted goes, shown or held; someone else's deletion is not one", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 20_000 });
  const me = "b".repeat(64);
  const other = "c".repeat(64);
  const shown = message({ at: 1000, text: "shown", who: me });
  const held = message({ at: 15_000, text: "held", who: me });
  const theirs = message({ at: 2000, text: "theirs", who: other });
  for (const m of [shown, held, theirs]) chat.offer(m);
  // Someone deleting another person's message deletes nothing.
  assert.equal(deleted(chat, deletion(me, theirs.id)), 0);
  assert.deepEqual(texts(chat), ["shown", "theirs"]);
  assert.equal(deleted(chat, deletion(me, shown.id)), 1);
  assert.equal(deleted(chat, deletion(me, held.id)), 1);
  assert.deepEqual(texts(chat), ["theirs"]);
  assert.equal(chat.counts().held, 0);
  assert.equal(chat.counts().dropped.removed, 2);
  // A deletion naming nothing the queue has deletes nothing.
  assert.equal(deleted(chat, deletion(me, "d".repeat(64))), 0);
});

test("a deletion that comes before its message (the history comes newest first) takes it when it arrives, and only for its author", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 10_000, edgeMs: 10_000 });
  const me = "b".repeat(64);
  const mine = message({ at: 1000, text: "mine", who: me });
  const theirs = message({ at: 2000, text: "theirs", who: "c".repeat(64) });
  deleted(chat, deletion(me, mine.id));
  // The same person "deleting" someone else's message must not hide it later either.
  deleted(chat, deletion(me, theirs.id));
  assert.equal(chat.offer(mine), "dropped");
  assert.equal(chat.offer(theirs), "shown");
  assert.deepEqual(texts(chat), ["theirs"]);
  // An impostor's deletion of a message cannot stand in for its author's: the author's still counts.
  const mine2 = message({ at: 3000, text: "mine2", who: me });
  deleted(chat, deletion(me, mine2.id));
  deleted(chat, deletion("e".repeat(64), mine2.id));
  assert.equal(chat.offer(mine2), "dropped");
});

test("a deletion applies however much else has happened since: the queue's own messages are the author record, not a capped store of room events", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 1_000_000, edgeMs: 1_000_000 });
  const me = "b".repeat(64);
  const mine = message({ at: 900_000, text: "mine", who: me });
  chat.offer(mine);
  // More than the page's store of room records (400) goes by.
  for (let i = 0; i < 450; i++)
    chat.offer(message({ at: 2 + i, who: sender(i) }));
  assert.ok(texts(chat).length > 0);
  assert.ok(chat.messages().some((m) => m.id === mine.id));
  assert.equal(deleted(chat, deletion(me, mine.id)), 1);
  assert.ok(!chat.messages().some((m) => m.id === mine.id));
});

test("the memory of deletions is bounded", () => {
  const chat = viewer();
  chat.tick({ playheadMs: 1_000_000, edgeMs: 1_000_000 });
  const me = "b".repeat(64);
  const first = message({ at: 1, who: me });
  chat.noteDeletion(me, [first.id]);
  for (let i = 0; i < GONE_MAX; i++) chat.noteDeletion(me, [id()]);
  assert.notEqual(chat.offer(first), "dropped");
});
