import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GalleryRuntime,
  type GalleryTagView,
  type GalleryWorldDefinition,
} from "../src/index.js";
import {
  MockTransport,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  type TestClock,
} from "./support.js";

const DEFAULT_WALL: GalleryWorldDefinition = { worldId: "gallery", name: "The Tag Wall", kind: "gallery" };

async function postTag(
  runtime: GalleryRuntime,
  sessionId: string,
  pubkey: string,
  payload: unknown,
  clock: TestClock,
  overrides: { commandId?: string; issuedAt?: number; expiresAt?: number } = {},
) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, pubkey, "postTag", payload as never, clock.nowSeconds(), overrides),
  );
}

async function removeTag(
  runtime: GalleryRuntime,
  sessionId: string,
  pubkey: string,
  payload: unknown,
  clock: TestClock,
  overrides: { commandId?: string } = {},
) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, pubkey, "removeTag", payload as never, clock.nowSeconds(), overrides),
  );
}

function taggedEvents(transport: MockTransport): Array<{ type: string; data?: any }> {
  return transport.events().filter((event) => event.type === "gallery:tagged");
}

function removedEvents(transport: MockTransport): Array<{ type: string; data?: any }> {
  return transport.events().filter((event) => event.type === "gallery:removed");
}

test("postTag trims text, validates it, and refreshes interest plus a gallery:tagged event for every session", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir, { worlds: [DEFAULT_WALL] }), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const joinedA = await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    const joinedB = await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    assert.deepEqual(joinedA.result, { ok: true });
    assert.deepEqual(joinedB.result, { ok: true });
    transportA.messages.length = 0;
    transportB.messages.length = 0;

    const result = await postTag(runtime, "s-a", PLAYER_A, { text: "  first note  " }, clock);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const tag = result.result as unknown as GalleryTagView;
    assert.equal(tag.text, "first note");
    assert.equal(tag.authorPubkey, PLAYER_A);
    assert.equal(tag.authorName, "Ada");
    assert.equal(tag.createdAt, clock.nowSeconds());
    assert.match(tag.id, /^tag-[0-9a-f-]{36}$/);
    assert.equal(runtime.tagCount, 1);
    assert.deepEqual(runtime.state.tags, [
      { id: tag.id, text: "first note", authorPubkey: PLAYER_A, createdAt: tag.createdAt },
    ]);

    for (const transport of [transportA, transportB]) {
      const interest = transport.latest("world:interest");
      assert.equal(interest.tagCount, 1);
      assert.deepEqual(interest.tags, [tag]);
      assert.deepEqual(interest.limits, { maxTags: 24, maxTagLength: 80, maxTagsPerPlayer: 3 });
      assert.equal(interest.worldId, "gallery");
      assert.equal(interest.shardId, "main");
      assert.deepEqual(transport.events(), [
        { type: "gallery:tagged", data: { from: PLAYER_A, name: "Ada", tag, at: tag.createdAt } },
      ]);
    }
    assert.deepEqual(transportA.latest("world:interest").self, { pubkey: PLAYER_A, name: "Ada" });
    assert.deepEqual(transportA.latest("world:interest").players, [{ pubkey: PLAYER_B, name: "Ben" }]);
    assert.deepEqual(transportB.latest("world:interest").self, { pubkey: PLAYER_B, name: "Ben" });
    assert.deepEqual(transportB.latest("world:interest").players, [{ pubkey: PLAYER_A, name: "Ada" }]);

    // A second player's tag appends in posting order and is attributed to them.
    const second = await postTag(runtime, "s-b", PLAYER_B, { text: "  second note with  inner  spaces " }, clock);
    assert.equal(second.ok, true);
    if (!second.ok) return;
    const secondTag = second.result as unknown as GalleryTagView;
    assert.equal(secondTag.text, "second note with  inner  spaces");
    assert.equal(secondTag.authorName, "Ben");
    assert.equal(runtime.tagCount, 2);
    assert.deepEqual(
      transportA.latest("world:interest").tags.map((view: GalleryTagView) => view.id),
      [tag.id, secondTag.id],
    );
    assert.equal(transportA.latest("world:interest").tagCount, 2);
    assert.equal(taggedEvents(transportA).length, 2);
  } finally {
    await runtime.dispose();
  }
});

test("postTag measures the cap in Unicode code points and accepts exactly the configured length", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "gallery", name: "The Tag Wall", kind: "gallery", maxTagLength: 3, maxTagsPerPlayer: 3 }],
  });
  const runtime = await openRuntime(host, { clock });
  try {
    const transport = new MockTransport();
    const joined = await joinAs(runtime, transport, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(joined.result, { ok: true });

    const emoji = await postTag(runtime, "s-a", PLAYER_A, { text: "😀😀😀" }, clock);
    assert.equal(emoji.ok, true);
    if (emoji.ok) assert.equal((emoji.result as unknown as GalleryTagView).text, "😀😀😀");

    const tooLong = await postTag(runtime, "s-a", PLAYER_A, { text: "😀😀😀😀" }, clock);
    assert.equal(tooLong.ok, false);
    if (!tooLong.ok) assert.equal(tooLong.code, "tag_too_long");
    assert.equal(runtime.tagCount, 1);
  } finally {
    await runtime.dispose();
  }
});

test("invalid commands and envelopes are rejected without mutating state, interest or events", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir, { worlds: [DEFAULT_WALL] }), { clock });
  try {
    const transportA = new MockTransport();
    const joined = await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    assert.deepEqual(joined.result, { ok: true });
    transportA.messages.length = 0;

    const now = clock.nowSeconds();
    const ghost = await runtime.handleCommand(
      "s-ghost",
      commandFor(runtime, PLAYER_A, "postTag", { text: "hello" }, now, { commandId: "ghost-1" }),
    );
    assert.deepEqual(
      { ok: ghost.ok, code: ghost.ok ? undefined : ghost.code, commandId: ghost.commandId },
      { ok: false, code: "not_joined", commandId: "ghost-1" },
    );

    const unknown = await runtime.handleCommand(
      "s-a",
      commandFor(runtime, PLAYER_A, "dance", { step: 1 }, now, { commandId: "unknown-1" }),
    );
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.code, "unknown_command");
    assert.equal(unknown.commandId, "unknown-1");

    const invalidEnvelopes = [
      {
        name: "wrong world",
        overrides: { worldId: "other-world" },
        reason: "command_world_mismatch",
      },
      {
        name: "wrong shard",
        overrides: { shardId: "other-shard" },
        reason: "command_shard_mismatch",
      },
      {
        name: "wrong ruleset",
        overrides: { rulesetHash: "0".repeat(64) },
        reason: "command_ruleset_mismatch",
      },
      {
        name: "expired",
        overrides: { expiresAt: now - 1, commandId: "expired-1" },
        reason: "command_expired",
      },
    ];
    for (const entry of invalidEnvelopes) {
      const result = await runtime.handleCommand(
        "s-a",
        commandFor(runtime, PLAYER_A, "postTag", { text: "hello" }, now, entry.overrides),
      );
      assert.equal(result.ok, false, entry.name);
      if (!result.ok) assert.equal(result.code, entry.reason, entry.name);
    }

    // Identity comes from the authenticated session; a valid envelope for
    // another player cannot be sent on this session.
    const mismatch = await runtime.handleCommand(
      "s-a",
      commandFor(runtime, PLAYER_B, "postTag", { text: "hello" }, now, { commandId: "mismatch-1" }),
    );
    assert.deepEqual(
      { ok: mismatch.ok, code: mismatch.ok ? undefined : mismatch.code, commandId: mismatch.commandId },
      { ok: false, code: "identity_mismatch", commandId: "mismatch-1" },
    );

    const badPayloads: Array<{ name: string; payload: unknown; code: string }> = [
      { name: "missing text", payload: {}, code: "invalid_payload" },
      { name: "non-string text", payload: { text: 5 }, code: "invalid_payload" },
      { name: "array payload", payload: ["hello"], code: "invalid_payload" },
      { name: "empty text", payload: { text: "" }, code: "tag_empty" },
      { name: "whitespace text", payload: { text: "   \t  " }, code: "tag_empty" },
      { name: "newline text", payload: { text: "two\nlines" }, code: "invalid_tag_text" },
      { name: "tab text", payload: { text: "two\tcells" }, code: "invalid_tag_text" },
      { name: "too long", payload: { text: "x".repeat(81) }, code: "tag_too_long" },
    ];
    for (const entry of badPayloads) {
      const result = await postTag(runtime, "s-a", PLAYER_A, entry.payload, clock);
      assert.equal(result.ok, false, entry.name);
      if (!result.ok) assert.equal(result.code, entry.code, entry.name);
    }

    const removeBad = [
      { name: "missing id", payload: {}, code: "invalid_payload" },
      { name: "non-string id", payload: { id: 7 }, code: "invalid_payload" },
      { name: "empty id", payload: { id: "   " }, code: "invalid_payload" },
      { name: "overlong id", payload: { id: "x".repeat(129) }, code: "invalid_payload" },
      { name: "unknown id", payload: { id: "tag-missing" }, code: "tag_not_found" },
    ];
    for (const entry of removeBad) {
      const result = await removeTag(runtime, "s-a", PLAYER_A, entry.payload, clock);
      assert.equal(result.ok, false, entry.name);
      if (!result.ok) assert.equal(result.code, entry.code, entry.name);
    }

    // Not one of the rejected commands changed authoritative state, refreshed
    // interest or emitted an event.
    assert.equal(runtime.tagCount, 0);
    assert.deepEqual(runtime.state.tags, []);
    assert.equal(transportA.count("world:event"), 0);
    assert.equal(transportA.interests().length, 0);

    // Failed commands are not cached: the same commandId can retry and succeed.
    const failedRetry = await postTag(runtime, "s-a", PLAYER_A, { text: "" }, clock, { commandId: "retry-1" });
    assert.equal(failedRetry.ok, false);
    const succeeded = await postTag(runtime, "s-a", PLAYER_A, { text: "retried" }, clock, { commandId: "retry-1" });
    assert.equal(succeeded.ok, true);
    assert.equal(succeeded.duplicate, undefined);
    assert.equal(runtime.tagCount, 1);
    assert.equal(transportA.count("world:event"), 1);
  } finally {
    await runtime.dispose();
  }
});

test("per-player and per-world caps reject extra tags and removal frees room", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "gallery", name: "The Tag Wall", kind: "gallery", maxTags: 3, maxTagsPerPlayer: 2, maxTagLength: 20 }],
  });
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const joinedA = await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    const joinedB = await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    assert.deepEqual(joinedA.result, { ok: true });
    assert.deepEqual(joinedB.result, { ok: true });
    transportA.messages.length = 0;
    transportB.messages.length = 0;

    const first = await postTag(runtime, "s-a", PLAYER_A, { text: "a".repeat(20) }, clock);
    assert.equal(first.ok, true);
    const second = await postTag(runtime, "s-a", PLAYER_A, { text: "second" }, clock);
    assert.equal(second.ok, true);
    const interestCountBefore = transportA.interests().length;
    const eventCountBefore = transportA.count("world:event");

    const thirdOwn = await postTag(runtime, "s-a", PLAYER_A, { text: "third" }, clock);
    assert.equal(thirdOwn.ok, false);
    if (!thirdOwn.ok) assert.equal(thirdOwn.code, "tag_limit_reached");
    assert.equal(runtime.tagCount, 2);
    assert.equal(transportA.interests().length, interestCountBefore);
    assert.equal(transportA.count("world:event"), eventCountBefore);

    // The second player can still use the remaining world slot.
    const third = await postTag(runtime, "s-b", PLAYER_B, { text: "b's tag" }, clock);
    assert.equal(third.ok, true);
    if (!third.ok) return;
    const thirdTag = third.result as unknown as GalleryTagView;
    assert.equal(runtime.tagCount, 3);

    const full = await postTag(runtime, "s-b", PLAYER_B, { text: "no room" }, clock);
    assert.equal(full.ok, false);
    if (!full.ok) assert.equal(full.code, "tag_wall_full");
    assert.equal(runtime.tagCount, 3);

    // Removing one own tag frees a world slot, not the other player's tag.
    const firstId = (first as { ok: true; result: unknown }).result as GalleryTagView;
    const removed = await removeTag(runtime, "s-a", PLAYER_A, { id: firstId.id }, clock);
    assert.equal(removed.ok, true);
    assert.equal(runtime.tagCount, 2);
    const afterRemove = await postTag(runtime, "s-b", PLAYER_B, { text: "now room" }, clock);
    assert.equal(afterRemove.ok, true);
    assert.equal(runtime.tagCount, 3);
    assert.deepEqual(
      runtime.state.tags.map((tag) => tag.text),
      ["second", "b's tag", "now room"],
    );
    void thirdTag;
  } finally {
    await runtime.dispose();
  }
});

test("removeTag is owner-only; removal updates interest and emits exactly one gallery:removed", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir, { worlds: [DEFAULT_WALL] }), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    assert.deepEqual((await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" })).result, {
      ok: true,
    });
    assert.deepEqual((await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" })).result, {
      ok: true,
    });
    const postedA = await postTag(runtime, "s-a", PLAYER_A, { text: "mine" }, clock);
    const postedB = await postTag(runtime, "s-b", PLAYER_B, { text: "theirs" }, clock);
    assert.equal(postedA.ok, true);
    assert.equal(postedB.ok, true);
    const tagA = (postedA as { ok: true; result: unknown }).result as GalleryTagView;
    const tagB = (postedB as { ok: true; result: unknown }).result as GalleryTagView;
    transportA.messages.length = 0;
    transportB.messages.length = 0;

    // The other player's tag cannot be removed, even with a valid, joined session.
    const foreign = await removeTag(runtime, "s-a", PLAYER_A, { id: tagB.id }, clock);
    assert.equal(foreign.ok, false);
    if (!foreign.ok) assert.equal(foreign.code, "not_tag_owner");
    assert.equal(runtime.tagCount, 2);
    assert.equal(transportA.count("world:event"), 0);
    assert.equal(transportB.count("world:event"), 0);
    assert.equal(transportA.interests().length, 0);

    // The owner can remove it; both clients get refreshed interest and one event.
    const removed = await removeTag(runtime, "s-a", PLAYER_A, { id: tagA.id }, clock, { commandId: "remove-a" });
    assert.deepEqual(removed, {
      ok: true,
      result: { id: tagA.id, removed: true },
      commandId: "remove-a",
    });
    assert.equal(runtime.tagCount, 1);
    assert.deepEqual(runtime.state.tags.map((tag) => tag.id), [tagB.id]);
    for (const transport of [transportA, transportB]) {
      assert.deepEqual(
        transport.latest("world:interest").tags.map((view: GalleryTagView) => view.id),
        [tagB.id],
      );
      assert.deepEqual(removedEvents(transport), [
        { type: "gallery:removed", data: { from: PLAYER_A, name: "Ada", id: tagA.id, at: clock.nowSeconds() } },
      ]);
    }

    // Replaying the same remove command is idempotent and emits no second event.
    const replay = await removeTag(runtime, "s-a", PLAYER_A, { id: tagA.id }, clock, { commandId: "remove-a" });
    assert.equal(replay.ok, true);
    assert.equal(replay.duplicate, true);
    assert.equal(runtime.tagCount, 1);
    assert.equal(removedEvents(transportA).length, 1);

    // A fresh command against the already-removed id is an ordinary failure (not cached).
    const again = await removeTag(runtime, "s-a", PLAYER_A, { id: tagA.id }, clock);
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.code, "tag_not_found");

    // Ownership follows the pubkey across reconnect: Ben leaves, rejoins with a
    // fresh session and proof, and can still remove his own tag.
    await runtime.leaveSession("s-b");
    const rejoinedB = await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b-2" });
    assert.deepEqual(rejoinedB.result, { ok: true });
    const removedB = await removeTag(runtime, "s-b-2", PLAYER_B, { id: tagB.id }, clock);
    assert.equal(removedB.ok, true);
    assert.equal(runtime.tagCount, 0);
  } finally {
    await runtime.dispose();
  }
});

test("postTag is idempotent per player + commandId, including concurrent duplicates and replay after removal", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir, { worlds: [DEFAULT_WALL] }), { clock });
  try {
    const transport = new MockTransport();
    assert.deepEqual((await joinAs(runtime, transport, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" })).result, {
      ok: true,
    });
    transport.messages.length = 0;

    const firstCommandId = "tag-command-1";
    const first = await postTag(runtime, "s-a", PLAYER_A, { text: "only once" }, clock, { commandId: firstCommandId });
    assert.equal(first.ok, true);
    assert.equal(first.duplicate, undefined);
    assert.equal(first.commandId, firstCommandId);
    const tag = first.ok ? (first.result as unknown as GalleryTagView) : undefined;
    assert.ok(tag);
    assert.equal(runtime.tagCount, 1);
    assert.equal(transport.count("world:event"), 1);
    const interestAfterFirst = transport.interests().length;

    const replay = await postTag(runtime, "s-a", PLAYER_A, { text: "changed retry text" }, clock, {
      commandId: firstCommandId,
    });
    assert.ok(tag);
    assert.deepEqual(replay, { ok: true, result: tag, duplicate: true, commandId: firstCommandId });
    assert.equal(runtime.tagCount, 1);
    assert.equal(transport.count("world:event"), 1);
    assert.equal(transport.interests().length, interestAfterFirst);

    // A failed command with the same id is not cached; the retry creates the tag.
    const failed = await postTag(runtime, "s-a", PLAYER_A, { text: "" }, clock, { commandId: "tag-command-2" });
    assert.equal(failed.ok, false);
    const retried = await postTag(runtime, "s-a", PLAYER_A, { text: "retry succeeds" }, clock, {
      commandId: "tag-command-2",
    });
    assert.equal(retried.ok, true);
    assert.equal(retried.duplicate, undefined);
    assert.equal(runtime.tagCount, 2);

    // A duplicate arriving concurrently is serialized: exactly one execution.
    const concurrent = commandFor(runtime, PLAYER_A, "postTag", { text: "concurrent" }, clock.nowSeconds(), {
      commandId: "tag-command-concurrent",
    });
    const [one, two] = await Promise.all([
      runtime.handleCommand("s-a", concurrent),
      runtime.handleCommand("s-a", concurrent),
    ]);
    assert.equal(one.ok, true);
    assert.equal(two.ok, true);
    assert.equal(one.duplicate, undefined);
    assert.equal(two.duplicate, true);
    assert.deepEqual(one.ok && one.result, two.ok && two.result);
    assert.equal(runtime.tagCount, 3);
    assert.equal(taggedEvents(transport).length, 3);

    // Replaying an old post after its tag was removed must not re-create it.
    if (!tag) throw new Error("tag was not created");
    const removed = await removeTag(runtime, "s-a", PLAYER_A, { id: tag.id }, clock, { commandId: "remove-tag-1" });
    assert.equal(removed.ok, true);
    assert.equal(runtime.tagCount, 2);
    const replayAfterRemoval = await postTag(runtime, "s-a", PLAYER_A, { text: "only once" }, clock, {
      commandId: firstCommandId,
    });
    assert.equal(replayAfterRemoval.ok, true);
    assert.equal(replayAfterRemoval.duplicate, true);
    assert.equal(runtime.tagCount, 2);
  } finally {
    await runtime.dispose();
  }
});

test("join, leave and tag changes refresh interest only for connected sessions", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir, { worlds: [DEFAULT_WALL] }), { clock });
  try {
    // A joins: A gets its own interest snapshot.
    const transportA = new MockTransport();
    assert.deepEqual((await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" })).result, {
      ok: true,
    });
    assert.equal(transportA.interests().length, 1);
    assert.deepEqual(transportA.latest("world:interest").players, []);

    // B joins: both existing and new sessions are refreshed.
    const transportB = new MockTransport();
    assert.deepEqual((await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" })).result, {
      ok: true,
    });
    assert.equal(transportA.interests().length, 2);
    assert.deepEqual(transportA.latest("world:interest").players, [{ pubkey: PLAYER_B, name: "Ben" }]);
    assert.equal(transportB.interests().length, 1);
    assert.deepEqual(transportB.latest("world:interest").players, [{ pubkey: PLAYER_A, name: "Ada" }]);

    // A tag change refreshes both sessions once (interest) and emits one event.
    const posted = await postTag(runtime, "s-a", PLAYER_A, { text: "hi" }, clock);
    assert.equal(posted.ok, true);
    if (!posted.ok) return;
    const tag = posted.result as unknown as GalleryTagView;
    assert.equal(transportA.interests().length, 3);
    assert.equal(transportB.interests().length, 2);
    assert.deepEqual(transportA.latest("world:interest").tags, [tag]);
    assert.deepEqual(transportB.latest("world:interest").tags, [tag]);

    // B leaves: A's interest is refreshed with B gone; B receives nothing more.
    const interestsB = transportB.interests().length;
    await runtime.leaveSession("s-b");
    assert.equal(transportA.interests().length, 4);
    assert.deepEqual(transportA.latest("world:interest").players, []);
    assert.equal(transportB.interests().length, interestsB);
    assert.equal(runtime.playerCount, 1);
    // Tags survive the author leaving.
    assert.equal(runtime.tagCount, 1);

    // A leaves: no connected sessions remain, and no further messages are sent.
    const interestsA = transportA.interests().length;
    await runtime.leaveSession("s-a");
    assert.equal(transportA.interests().length, interestsA);
    assert.equal(runtime.playerCount, 0);
    assert.equal(runtime.tagCount, 1);
    assert.equal(runtime.kick(PLAYER_A), false);
    // Both player records remain so the wall keeps author names and exports work.
    assert.deepEqual(Object.keys(runtime.state.players).sort(), [PLAYER_A, PLAYER_B].sort());
  } finally {
    await runtime.dispose();
  }
});
