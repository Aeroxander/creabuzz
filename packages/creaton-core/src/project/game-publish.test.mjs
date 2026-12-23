import assert from "node:assert/strict";
import test from "node:test";
import { KIND_LAUNCH_RECORD } from "../kinds.ts";
import { gameBlock } from "./game.ts";
import {
  agentGameId,
  agentGameRecordTemplate,
  agentGameRef,
  agentGameTopics,
} from "./game-publish.ts";

test("an agent-published game record carries the project fields and the game block", () => {
  const game = gameBlock({
    url: "https://content.example/g/abc/client/index.html",
    package: "a".repeat(64),
    mark: "★",
  });
  const record = agentGameRecordTemplate({
    id: "orb-collect-aaaaaaaa",
    name: "Orb Collect",
    pitch: "Collect orbs. Steal the lead.",
    game,
    topics: ["multiplayer", "arcade", "multiplayer"],
    at: 1234,
  });
  assert.equal(record.kind, KIND_LAUNCH_RECORD);
  assert.equal(record.created_at, 1234);
  assert.deepEqual(record.tags, [
    ["d", "orb-collect-aaaaaaaa"],
    ["name", "Orb Collect"],
    ["t", "dao-launchpad"],
    ["admission", "curated"],
    ["t", "multiplayer"],
    ["t", "arcade"],
  ]);
  const content = JSON.parse(record.content);
  assert.equal(content.pitch, "Collect orbs. Steal the lead.");
  assert.equal(content.stage, "draft");
  assert.equal(content.started, 1234);
  assert.deepEqual(content.game, game);
  assert.equal(
    agentGameId("Orb Collect!", "a".repeat(64)),
    "orb-collect-aaaaaaaa",
  );
  assert.equal(
    agentGameRef("orb-collect-aaaaaaaa", "b".repeat(64)),
    "orb-collect-aaaaaaaa-bbbbbbbbbbbbbbbb",
  );
});

test("agent publish helpers bound input and keep at most five topics", () => {
  assert.deepEqual(agentGameTopics("Racing, #arcade bad! ultra"), [
    "racing",
    "arcade",
    "ultra",
  ]);
  assert.deepEqual(agentGameTopics("aa bb cc dd ee ff gg"), [
    "aa",
    "bb",
    "cc",
    "dd",
    "ee",
  ]);
  assert.throws(() =>
    agentGameRecordTemplate({
      id: "bad id",
      name: "N",
      pitch: "P",
      game: gameBlock({ url: "https://x.test/a" }),
      at: 1,
    }),
  );
  assert.throws(() =>
    agentGameRecordTemplate({
      id: "ok",
      name: "",
      pitch: "P",
      game: gameBlock({ url: "https://x.test/a" }),
      at: 1,
    }),
  );
  assert.throws(() =>
    agentGameRecordTemplate({
      id: "ok",
      name: "N",
      pitch: "x".repeat(141),
      game: gameBlock({ url: "https://x.test/a" }),
      at: 1,
    }),
  );
});
