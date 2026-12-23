// The game block of a project record, play counts and hearts. Run with:
// node --experimental-strip-types --test src/project/game.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_GAME_MARK,
  gameBlock,
  gameFromRecordContent,
  gameHeartTemplate,
  gameHearts,
  gamePlayStats,
  gamePlayTemplate,
  gameUrlProblem,
  parseGame,
} from "./game.ts";

const FOUNDER = "f".repeat(64);
const COORD = `37001:${FOUNDER}:beacon`;

test("a game block needs an https play address", () => {
  assert.equal(parseGame(null), null);
  assert.equal(parseGame({}), null);
  assert.equal(parseGame({ url: "http://games.example/x" }), null);
  assert.equal(parseGame({ url: "javascript:alert(1)" }), null);
  assert.equal(parseGame({ url: "https://user:pass@games.example/x" }), null);
  assert.equal(parseGame({ url: "not a link" }), null);
  assert.notEqual(parseGame({ url: "https://games.example/x?level=2" }), null);
  // A loopback content host is fine for local development; a public game link still needs https.
  assert.notEqual(
    parseGame({ url: "http://127.0.0.1:3012/g/abc/client/index.html" }),
    null,
  );
  assert.notEqual(
    parseGame({ url: "http://localhost:3012/g/abc/client/index.html" }),
    null,
  );
});

test("the optional fields take their defaults and are cleaned", () => {
  assert.deepEqual(parseGame({ url: "https://games.example/x" }), {
    url: "https://games.example/x",
    mode: "solo",
    color: "violet",
    mark: DEFAULT_GAME_MARK,
    controls: "",
  });
  assert.deepEqual(
    parseGame({
      url: " https://games.example/x ",
      mode: "multi",
      color: "lime",
      mark: "👾👾👾",
      controls: "  drag   to  paddle ",
    }),
    {
      url: "https://games.example/x",
      mode: "multi",
      color: "lime",
      mark: "👾👾",
      controls: "drag to paddle",
    },
  );
  // An unknown colour or mode is not a reason to lose the game.
  assert.equal(
    parseGame({ url: "https://games.example/x", color: "x", mode: "x" }).color,
    "violet",
  );
  assert.equal(
    parseGame({ url: "https://games.example/x", color: "x", mode: "x" }).mode,
    "solo",
  );
});

test("the URL rule says why in words", () => {
  assert.match(gameUrlProblem(""), /link/);
  assert.match(gameUrlProblem("http://x.example"), /https/);
  assert.match(gameUrlProblem("nonsense"), /link/);
  assert.equal(gameUrlProblem("https://x.example/a"), null);
  assert.equal(
    gameUrlProblem(`https://x.example/${"a".repeat(600)}`),
    "That link is too long.",
  );
});

test("a game is read from the record content and nothing else", () => {
  const content = JSON.stringify({
    pitch: "Keep the raft level.",
    game: { url: "https://games.example/raft", color: "cyan", mark: "🛟" },
  });
  assert.equal(
    gameFromRecordContent(content)?.url,
    "https://games.example/raft",
  );
  assert.equal(gameFromRecordContent(content)?.color, "cyan");
  assert.equal(gameFromRecordContent("not json"), null);
  assert.equal(
    gameFromRecordContent(JSON.stringify({ pitch: "not playable" })),
    null,
  );
  assert.equal(
    gameFromRecordContent(JSON.stringify({ game: { url: "http://x" } })),
    null,
  );
});

test("gameBlock throws the words when the link is not playable", () => {
  assert.throws(() => gameBlock({ url: "http://x" }), /https/);
  assert.deepEqual(
    gameBlock({ url: "https://x.example" }).mark,
    DEFAULT_GAME_MARK,
  );
  assert.equal(
    gameBlock({ url: "https://x.example", mode: "multi" }).mode,
    "multi",
  );
});

const NOW = 1_000_000;
const play = (id, pubkey, at, session, coordinate = COORD) => ({
  id,
  pubkey,
  created_at: at,
  tags: [
    ["a", coordinate],
    ...(session === undefined ? [] : [["session", session]]),
  ],
});

test("plays count sittings; playing counts people with a recent play", () => {
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  const C = "c".repeat(64);
  const stats = gamePlayStats(
    [
      play("p1", A, NOW - 100, "S1"),
      play("p2", A, NOW - 30, "S1"), // the same sitting's heartbeat: not a second play
      play("p3", B, NOW - 600, "S2"), // played, but not now
      play("p4", C, NOW - 10, undefined), // no session: the event id is the sitting
      play("p5", C, NOW + 120, "S4"), // from the future: not now
      { id: "x1", pubkey: A, created_at: NOW, tags: [["a", COORD]], kind: 1 },
      play("p6", A, NOW, "S5", "37001:other:x"),
    ],
    NOW,
  );
  assert.deepEqual(stats.get(COORD), {
    plays: 3,
    playing: 2,
    players: 3,
    lastAt: NOW - 10,
  });
  assert.equal(stats.get("37001:other:x")?.plays, 1);
  assert.equal(stats.get("37001:none:x"), undefined);
});

test("one person's old play does not make them playing now", () => {
  const A = "a".repeat(64);
  const stats = gamePlayStats([play("p1", A, NOW - 301, "S")], NOW);
  assert.equal(stats.get(COORD)?.playing, 0);
  assert.equal(
    gamePlayStats([play("p1", A, NOW - 300, "S")], NOW).get(COORD)?.playing,
    1,
  );
});

const FOUNDED = "37001:" + "f".repeat(64) + ":beacon";
const react = (id, pubkey, at, content, coordinate = FOUNDED) => ({
  id,
  pubkey,
  created_at: at,
  kind: 7,
  content,
  tags: [["a", coordinate]],
});

test("hearts count each person once, newest vote; a minus takes it back", () => {
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  const C = "c".repeat(64);
  const D = "d".repeat(64);
  const E = "e".repeat(64);
  const hearts = gameHearts(
    [
      react("h1", A, NOW - 50, "+"),
      react("h2", A, NOW - 10, "+"), // same heart again: still one
      react("h3", B, NOW - 20, ""), // an empty reaction is a like, as NIP-25 reads it
      react("h4", C, NOW - 20, "-"),
      react("h5", D, NOW - 30, "+"),
      react("h6", D, NOW - 5, "-"), // changed their mind
      react("h7", E, NOW - 30, "-"),
      react("h8", E, NOW - 5, "+"), // and back again
      react("h9", A, NOW - 1, "❤️"), // an emoji reaction is not a vote
      { ...react("h10", A, NOW, "+"), kind: 1 },
      react("h11", A, NOW - 1, "+", "37001:someone:else"),
    ],
    A,
  );
  assert.deepEqual(hearts.get(FOUNDED), { hearts: 3, mine: "h2" });
  assert.equal(hearts.get("37001:someone:else")?.hearts, 1);
  assert.equal(gameHearts([], A).size, 0);
  assert.deepEqual(gameHearts([react("h3", B, NOW, "")], null).get(FOUNDED), {
    hearts: 1,
    mine: null,
  });
});

test("a same-second tie is settled by id, not order", () => {
  const A = "a".repeat(64);
  const plus = react("a-plus", A, NOW, "+");
  const minus = react("z-minus", A, NOW, "-");
  assert.deepEqual(gameHearts([minus, plus], A).get(FOUNDED), {
    hearts: 0,
    mine: null,
  });
  assert.deepEqual(gameHearts([plus, minus], A).get(FOUNDED), {
    hearts: 0,
    mine: null,
  });
});

test("play and heart templates name the project and the sitting", () => {
  const p = gamePlayTemplate(COORD, FOUNDER, "session-1", 1234);
  assert.equal(p.kind, 47011);
  assert.deepEqual(p.tags, [
    ["a", COORD],
    ["p", FOUNDER],
    ["session", "session-1"],
  ]);
  assert.equal(p.created_at, 1234);
  assert.equal(gamePlayTemplate(COORD, FOUNDER, "s").created_at, undefined);
  const h = gameHeartTemplate({
    coordinate: COORD,
    founder: FOUNDER,
    recordId: "record-1",
  });
  assert.equal(h.kind, 7);
  assert.equal(h.content, "+");
  assert.deepEqual(h.tags, [
    ["a", COORD],
    ["e", "record-1"],
    ["p", FOUNDER],
    ["k", "37001"],
  ]);
});

test("an uploaded game can name its package without losing its link", () => {
  const digest = "a".repeat(64);
  assert.equal(
    parseGame({ url: "https://games.example/x", package: digest }).package,
    digest,
  );
  assert.equal(
    parseGame({ url: "https://games.example/x", package: "not-a-digest" })
      .package,
    undefined,
  );
  assert.equal(
    gameBlock({ url: "https://games.example/x", package: digest }).package,
    digest,
  );
  assert.throws(
    () => gameBlock({ url: "https://games.example/x", package: "bad" }),
    /package/,
  );
});

test("a game moment is a short note naming the game coordinate", async () => {
  const { gameMomentTemplate, GAME_MOMENT_MAX } = await import("./game.ts");
  const { KIND_GAME_MOMENT } = await import("../kinds.ts");
  const moment = gameMomentTemplate({
    coordinate: "37001:abc:raft",
    founder: "abc",
    content: "  The   last round was wild. ",
    recordId: "0001",
    at: 123,
  });
  assert.equal(moment.kind, KIND_GAME_MOMENT);
  assert.deepEqual(moment.tags, [
    ["a", "37001:abc:raft"],
    ["p", "abc"],
    ["e", "0001"],
    ["k", "37001"],
  ]);
  assert.equal(moment.content, "The last round was wild.");
  assert.equal(moment.created_at, 123);
  assert.throws(() =>
    gameMomentTemplate({ coordinate: "x", founder: "a", content: "   " }),
  );
  assert.throws(() =>
    gameMomentTemplate({
      coordinate: "x",
      founder: "a",
      content: "x".repeat(GAME_MOMENT_MAX + 1),
    }),
  );
});

test("a game cover is optional and only an HTTPS or loopback URL", async () => {
  const { gameBlock, parseGame, cleanGameCover } = await import("./game.ts");
  const base = gameBlock({
    url: "https://game.test/index.html",
    cover: "https://media.example/cover.webp",
  });
  assert.equal(base.cover, "https://media.example/cover.webp");
  assert.equal(parseGame(base)?.cover, "https://media.example/cover.webp");
  assert.equal(
    cleanGameCover("http://127.0.0.1:4340/media/cover.jpg"),
    "http://127.0.0.1:4340/media/cover.jpg",
  );
  assert.equal(cleanGameCover("javascript:alert(1)"), null);
  assert.equal(cleanGameCover("http://evil.example/cover.jpg"), null);
  assert.equal(gameBlock({ url: "https://game.test/" }).cover, undefined);
});
