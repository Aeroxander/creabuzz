import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { generateServerKeypair } from "@creaton/game-framework";
import {
  AUDIT_KINDS,
  CHAT_FILTER_MODES,
  DEFAULT_AUDIT_LIMIT,
  DEFAULT_AUTO_MUTE_REPORTS,
  DEFAULT_AUTO_MUTE_SECONDS,
  DEFAULT_CHAT_BLOCKED_WORDS,
  DEFAULT_CHAT_FILTER,
  DEFAULT_REPORT_INTERVAL_MS,
  HUB_CHAT_EVENT,
  HUB_EMOTE_EVENT,
  HUB_PRESENCE_EVENT,
  HUB_REACT_EVENT,
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  SAFETY_VERSION,
  filterChatText,
  resolveHostConfig,
  validateHubSafetyState,
  type HubAuditEntry,
  type HubHostConfig,
  type HubPresenceEventData,
  type HubSafetyState,
} from "../src/index.js";
import {
  ALLOW_ALL,
  MockTransport,
  NOW,
  PLAYER_A,
  PLAYER_A_KEYS,
  PLAYER_B,
  PLAYER_B_KEYS,
  PLAYER_C,
  PLAYER_C_KEYS,
  authFor,
  buildHost,
  commandFor,
  joinAs,
  makeClock,
  openRuntime,
  tempDir,
  type TestClock,
  type TestHost,
} from "./support.js";

type Runtime = Awaited<ReturnType<typeof openRuntime>>;

async function command(
  runtime: Runtime,
  sessionId: string,
  pubkey: string,
  type: string,
  payload: unknown,
  clock: TestClock,
  overrides: { commandId?: string } = {},
) {
  return runtime.handleCommand(
    sessionId,
    commandFor(runtime, pubkey, type, payload as never, clock.nowSeconds(), overrides),
  );
}

function eventsOf(transport: MockTransport, type: string): any[] {
  return transport.events().filter((event) => event.type === type);
}

function presenceOf(transport: MockTransport): HubPresenceEventData[] {
  return eventsOf(transport, HUB_PRESENCE_EVENT).map((event) => event.data as HubPresenceEventData);
}

function safetyPath(dir: string): string {
  return path.join(dir, "worlds", "commons.safety.json");
}

async function ownerAudit(runtime: Runtime, sessionId: string, pubkey: string, clock: TestClock, payload: unknown = {}) {
  const result = await command(runtime, sessionId, pubkey, "auditLog", payload, clock);
  assert.equal(result.ok, true);
  if (!result.ok) return [];
  return (result.result as unknown as { entries: HubAuditEntry[] }).entries;
}

test("report records into the audit log, is rate-limited and never notifies or reveals the reporter to the reported player", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { moderation: { ownerPubkeys: [PLAYER_A] } });
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    const reported = await command(
      runtime,
      "s-c",
      PLAYER_C,
      "report",
      { targetType: "player", targetId: PLAYER_B, reason: "harassment", note: "  mean words  " },
      clock,
    );
    assert.equal(reported.ok, true);
    if (!reported.ok) return;
    const reportId = (reported.result as unknown as { reportId: string }).reportId;
    assert.equal(typeof reportId, "string");
    assert.match(reportId, /^report-/);
    assert.equal((reported as any).reportId, reportId);
    assert.deepEqual(reported.result, { ok: true, reportId });

    // No event reaches the reported player (or anyone else), so the reporter stays hidden.
    assert.equal(transportB.events().length, 0);
    assert.equal(transportA.events().length, 0);
    assert.equal(transportC.events().length, 0);
    assert.equal(JSON.stringify(transportB.messages).includes(PLAYER_C), false);

    // Immediate duplicate report is rate-limited (default 1000 ms per reporter).
    const tooSoon = await command(
      runtime,
      "s-c",
      PLAYER_C,
      "report",
      { targetType: "player", targetId: PLAYER_B, reason: "spam" },
      clock,
    );
    assert.equal(tooSoon.ok, false);
    if (!tooSoon.ok) {
      assert.equal(tooSoon.code, "report_rate_limited");
      assert.equal((tooSoon as any).reason, "report_rate_limited");
    }
    clock.advanceSeconds(1);

    // `pubkey` is accepted as an alias for player/chat targets; messageId and prop targets work.
    const chatReport = await command(
      runtime,
      "s-c",
      PLAYER_C,
      "report",
      { targetType: "chat", pubkey: PLAYER_B, messageId: "msg-7", reason: "spam" },
      clock,
    );
    assert.equal(chatReport.ok, true);
    clock.advanceSeconds(1);
    const propReport = await command(
      runtime,
      "s-c",
      PLAYER_C,
      "report",
      { targetType: "prop", targetId: "prop-1", reason: "griefing" },
      clock,
    );
    assert.equal(propReport.ok, true);
    assert.notEqual((propReport as any).reportId, reportId);

    // Validation failures never consume the rate limit or emit events.
    const failures: Array<[unknown, string]> = [
      [{}, "invalid_payload"],
      [{ targetType: "world", targetId: PLAYER_B, reason: "spam" }, "invalid_payload"],
      [{ targetType: "player", targetId: "not-a-pubkey", reason: "spam" }, "report_invalid_target"],
      [{ targetType: "prop", targetId: "BAD ID", reason: "spam" }, "report_invalid_target"],
      [{ targetType: "player", targetId: PLAYER_B, reason: "boring" }, "report_invalid_reason"],
      [{ targetType: "player", targetId: PLAYER_B, reason: "spam", note: "x".repeat(281) }, "report_invalid_note"],
      [{ targetType: "player", targetId: PLAYER_B, reason: "spam", note: "line\nbreak" }, "report_invalid_note"],
      [{ targetType: "player", targetId: PLAYER_C, reason: "spam" }, "report_self"],
      [{ targetType: "player", targetId: PLAYER_B, reason: "spam", messageId: "" }, "invalid_payload"],
    ];
    for (const [payload, code] of failures) {
      const result = await command(runtime, "s-c", PLAYER_C, "report", payload, clock);
      assert.equal(result.ok, false, JSON.stringify(payload));
      if (!result.ok) assert.equal(result.code, code, JSON.stringify(payload));
    }
    assert.equal(transportB.events().length, 0);

    // The owner can read the report in the audit log; non-owners cannot.
    const entries = await ownerAudit(runtime, "s-a", PLAYER_A, clock);
    const reportEntries = entries.filter((entry) => entry.kind === "report");
    assert.equal(reportEntries.length, 3);
    assert.deepEqual(reportEntries[0], {
      at: NOW,
      kind: "report",
      actorPubkey: PLAYER_C,
      targetPubkey: PLAYER_B,
      detail: "player:harassment",
    });
    assert.equal(reportEntries[1]!.detail, "chat:spam");
    assert.equal(reportEntries[1]!.targetPubkey, PLAYER_B);
    assert.equal(reportEntries[2]!.detail, "prop:prop-1; reason:griefing");
    assert.equal(reportEntries[2]!.targetPubkey, undefined);

    const nonOwner = await command(runtime, "s-c", PLAYER_C, "auditLog", {}, clock);
    assert.equal(nonOwner.ok, false);
    if (!nonOwner.ok) assert.equal(nonOwner.code, "not_owner");

    // The report record (with private note) is persisted in the safety sidecar.
    const saved = JSON.parse(await readFile(safetyPath(dir), "utf8")) as HubSafetyState;
    assert.equal(saved.reports.length, 3);
    assert.equal(saved.reports[0]!.reporterPubkey, PLAYER_C);
    assert.equal(saved.reports[0]!.note, "mean words");
    assert.equal(validateHubSafetyState(saved), true);
  } finally {
    await runtime.dispose();
  }
});

test("per-reporter mute hides the target's chat, emotes and reacts from the muter only; the muted player can still play", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    const muted = await command(runtime, "s-a", PLAYER_A, "mute", { pubkey: PLAYER_B }, clock);
    assert.equal(muted.ok, true);
    if (!muted.ok) return;
    assert.deepEqual(muted.result, { ok: true, pubkey: PLAYER_B, muted: true });
    assert.equal((muted as any).muted, true);
    // Repeating mute is idempotent.
    const mutedAgain = await command(runtime, "s-a", PLAYER_A, "mute", { pubkey: PLAYER_B.toUpperCase() }, clock);
    assert.equal(mutedAgain.ok, true);
    if (mutedAgain.ok) assert.equal((mutedAgain as any).muted, true);

    // Ben's chat reaches himself and Cara, never Ada.
    clock.advanceSeconds(0.5);
    const chat = await command(runtime, "s-b", PLAYER_B, "chat", { text: "hello from Ben" }, clock);
    assert.equal(chat.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 0);
    assert.equal(eventsOf(transportC, HUB_CHAT_EVENT).length, 1);
    assert.equal(eventsOf(transportB, HUB_CHAT_EVENT).length, 1);
    assert.equal(eventsOf(transportC, HUB_CHAT_EVENT)[0]!.data.text, "hello from Ben");

    // Ben's emote reaches Cara and Ben, never Ada.
    clock.advanceSeconds(0.5);
    const emote = await command(runtime, "s-b", PLAYER_B, "emote", { emote: "wave" }, clock);
    assert.equal(emote.ok, true);
    assert.equal(eventsOf(transportA, HUB_EMOTE_EVENT).length, 0);
    assert.equal(eventsOf(transportC, HUB_EMOTE_EVENT).length, 1);
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, 1);

    // Ben's react reaches Cara and Ben, never Ada.
    clock.advanceSeconds(0.5);
    const react = await command(runtime, "s-b", PLAYER_B, "react", { emoji: "🔥" }, clock);
    assert.equal(react.ok, true);
    assert.equal(eventsOf(transportA, HUB_REACT_EVENT).length, 0);
    assert.equal(eventsOf(transportC, HUB_REACT_EVENT).length, 1);
    assert.equal(eventsOf(transportB, HUB_REACT_EVENT).length, 1);

    // A per-reporter mute keeps movement visibility: Ada still sees Ben in interest.
    clock.advanceSeconds(0.1);
    const moved = await command(runtime, "s-b", PLAYER_B, "move", { x: 2, z: 1 }, clock);
    assert.equal(moved.ok, true);
    assert.ok(transportA.latest("world:interest").players.some((player: any) => player.pubkey === PLAYER_B));
    assert.equal(runtime.isMuted(PLAYER_B), false);

    // Unmute restores delivery; validation is readable.
    const unmuted = await command(runtime, "s-a", PLAYER_A, "unmute", { pubkey: PLAYER_B }, clock);
    assert.equal(unmuted.ok, true);
    if (unmuted.ok) assert.equal((unmuted as any).muted, false);
    transportA.messages.length = 0;
    clock.advanceSeconds(1);
    const afterUnmute = await command(runtime, "s-b", PLAYER_B, "chat", { text: "back again" }, clock);
    assert.equal(afterUnmute.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 1);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT)[0]!.data.text, "back again");

    const badPubkey = await command(runtime, "s-a", PLAYER_A, "mute", { pubkey: "nope" }, clock);
    assert.equal(badPubkey.ok, false);
    if (!badPubkey.ok) assert.equal(badPubkey.code, "invalid_pubkey");
    const missingPubkey = await command(runtime, "s-a", PLAYER_A, "mute", {}, clock);
    assert.equal(missingPubkey.ok, false);
    if (!missingPubkey.ok) assert.equal(missingPubkey.code, "invalid_payload");
    const self = await command(runtime, "s-a", PLAYER_A, "mute", { pubkey: PLAYER_A }, clock);
    assert.equal(self.ok, false);
    if (!self.ok) assert.equal(self.code, "invalid_target");
  } finally {
    await runtime.dispose();
  }
});

test("block hides the blocked player's chat, presence and movement from the blocker only; the blocked player can still play", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });

    const blocked = await command(runtime, "s-a", PLAYER_A, "block", { pubkey: PLAYER_B }, clock);
    assert.equal(blocked.ok, true);
    if (!blocked.ok) return;
    assert.deepEqual(blocked.result, { ok: true, pubkey: PLAYER_B, blocked: true });

    // Block immediately filters Ben out of Ada's interest; Cara and Ben still see each other.
    assert.deepEqual(transportA.latest("world:interest").players, [
      { pubkey: PLAYER_C, name: "Cara", x: 0, z: 0, yaw: 0 },
    ]);
    assert.ok(transportC.latest("world:interest").players.some((player: any) => player.pubkey === PLAYER_B));
    assert.ok(transportB.latest("world:interest").players.some((player: any) => player.pubkey === PLAYER_A));

    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    // Ben can still play: chat, emote, react and move are accepted; Ada sees none of them.
    clock.advanceSeconds(0.5);
    const chat = await command(runtime, "s-b", PLAYER_B, "chat", { text: "blocked chat" }, clock);
    assert.equal(chat.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 0);
    assert.equal(eventsOf(transportC, HUB_CHAT_EVENT).length, 1);
    clock.advanceSeconds(0.5);
    assert.equal((await command(runtime, "s-b", PLAYER_B, "emote", { emote: "dance" }, clock)).ok, true);
    assert.equal(eventsOf(transportA, HUB_EMOTE_EVENT).length, 0);
    assert.equal(eventsOf(transportC, HUB_EMOTE_EVENT).length, 1);
    clock.advanceSeconds(0.5);
    assert.equal((await command(runtime, "s-b", PLAYER_B, "react", { emoji: "👍" }, clock)).ok, true);
    assert.equal(eventsOf(transportA, HUB_REACT_EVENT).length, 0);
    assert.equal(eventsOf(transportC, HUB_REACT_EVENT).length, 1);
    clock.advanceSeconds(0.1);
    const moved = await command(runtime, "s-b", PLAYER_B, "move", { x: 4, z: 4 }, clock);
    assert.equal(moved.ok, true);
    assert.ok(transportA.latest("world:interest").players.every((player: any) => player.pubkey !== PLAYER_B));
    assert.ok(transportC.latest("world:interest").players.some((player: any) => player.pubkey === PLAYER_B));

    // Ben leaving is hidden from Ada but announced to Cara.
    await runtime.leaveSession("s-b");
    assert.equal(presenceOf(transportA).length, 0);
    assert.ok(presenceOf(transportC).some((event) => event.action === "left" && event.pubkey === PLAYER_B));

    // Unblock restores visibility and chat after Ben rejoins.
    const unblocked = await command(runtime, "s-a", PLAYER_A, "unblock", { pubkey: PLAYER_B }, clock);
    assert.equal(unblocked.ok, true);
    if (unblocked.ok) assert.equal((unblocked as any).blocked, false);
    const transportB2 = new MockTransport();
    await joinAs(runtime, transportB2, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b2" });
    assert.ok(transportA.latest("world:interest").players.some((player: any) => player.pubkey === PLAYER_B));
    transportA.messages.length = 0;
    clock.advanceSeconds(1);
    const again = await command(runtime, "s-b2", PLAYER_B, "chat", { text: "visible again" }, clock);
    assert.equal(again.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 1);
  } finally {
    await runtime.dispose();
  }
});

test("auto-mute after N distinct reports rejects chat and emotes for everyone until T expires", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    moderation: { autoMuteReports: 2, autoMuteSeconds: 60, reportIntervalMs: 0 },
  });
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });
    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;

    // One report from Ada: not auto-muted yet.
    const first = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "report",
      { targetType: "player", targetId: PLAYER_B, reason: "spam" },
      clock,
    );
    assert.equal(first.ok, true);
    assert.equal(runtime.isMuted(PLAYER_B), false);
    clock.advanceSeconds(1);
    const stillChat = await command(runtime, "s-b", PLAYER_B, "chat", { text: "still here" }, clock);
    assert.equal(stillChat.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 1);

    // A second report from the same reporter does not count as a distinct report.
    const repeat = await command(
      runtime,
      "s-a",
      PLAYER_A,
      "report",
      { targetType: "chat", targetId: PLAYER_B, reason: "spam" },
      clock,
    );
    assert.equal(repeat.ok, true);
    assert.equal(runtime.isMuted(PLAYER_B), false);

    // A distinct reporter (Cara) reaches the threshold of 2 -> auto-muted globally for 60 s.
    const second = await command(
      runtime,
      "s-c",
      PLAYER_C,
      "report",
      { targetType: "chat", targetId: PLAYER_B, messageId: "m-1", reason: "harassment" },
      clock,
    );
    assert.equal(second.ok, true);
    assert.equal(runtime.isMuted(PLAYER_B), true);
    const snapshot = runtime.safetySnapshot();
    assert.equal(snapshot.autoMutes[PLAYER_B]?.reportCount, 2);
    assert.equal(snapshot.autoMutes[PLAYER_B]?.until, clock.nowSeconds() + 60);

    transportA.messages.length = 0;
    transportB.messages.length = 0;
    transportC.messages.length = 0;
    clock.advanceSeconds(1);
    const mutedChat = await command(runtime, "s-b", PLAYER_B, "chat", { text: "am I muted?" }, clock);
    assert.equal(mutedChat.ok, false);
    if (!mutedChat.ok) {
      assert.equal(mutedChat.code, "muted");
      assert.equal(mutedChat.error, "You are muted.");
      assert.equal((mutedChat as any).reason, "muted");
    }
    const mutedEmote = await command(runtime, "s-b", PLAYER_B, "emote", { emote: "wave" }, clock);
    assert.equal(mutedEmote.ok, false);
    if (!mutedEmote.ok) assert.equal(mutedEmote.code, "muted");
    const mutedEdit = await command(
      runtime,
      "s-b",
      PLAYER_B,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] },
      clock,
    );
    assert.equal(mutedEdit.ok, false);
    if (!mutedEdit.ok) assert.equal(mutedEdit.code, "muted");
    // Nothing was broadcast to any other client.
    assert.equal(transportA.events().length, 0);
    assert.equal(transportC.events().length, 0);
    assert.equal(eventsOf(transportB, HUB_CHAT_EVENT).length, 0);
    assert.equal(eventsOf(transportB, HUB_EMOTE_EVENT).length, 0);
    // A muted player can still move.
    clock.advanceSeconds(0.1);
    const moved = await command(runtime, "s-b", PLAYER_B, "move", { x: 3, z: 3 }, clock);
    assert.equal(moved.ok, true);

    // After T expires the auto-mute lapses and chat reaches others again.
    clock.advanceSeconds(60);
    const afterExpiry = await command(runtime, "s-b", PLAYER_B, "chat", { text: "free again" }, clock);
    assert.equal(afterExpiry.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 1);
    assert.equal(runtime.isMuted(PLAYER_B), false);
  } finally {
    await runtime.dispose();
  }
});

test("non-owner cannot kick, ban, unban, freeze or read the audit log", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { moderation: { ownerPubkeys: [PLAYER_A] } });
  const runtime = await openRuntime(host, { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });

    const attempts: Array<[string, unknown]> = [
      ["kick", { pubkey: PLAYER_B, reason: "nope" }],
      ["ban", { pubkey: PLAYER_B, reason: "nope" }],
      ["unban", { pubkey: PLAYER_B }],
      ["freeze", { frozen: true, reason: "nope" }],
      ["auditLog", {}],
    ];
    for (const [type, payload] of attempts) {
      const result = await command(runtime, "s-c", PLAYER_C, type, payload, clock);
      assert.equal(result.ok, false, type);
      if (!result.ok) {
        assert.equal(result.code, "not_owner", type);
        assert.equal((result as any).reason, "not_owner", type);
        assert.equal(result.error, "Only the host owner can run this command.");
      }
    }

    // None of the rejected owner commands changed anything.
    assert.equal(runtime.playerCount, 3);
    assert.equal(runtime.isFrozen(), false);
    assert.equal(runtime.safetySnapshot().bans[PLAYER_B], undefined);
    assert.equal(transportB.closed, undefined);
    assert.equal(transportC.closed, undefined);

    // A host with no configured owners rejects everyone for owner-only commands.
    const noOwnerDir = await tempDir(t);
    const noOwnerRuntime = await openRuntime(buildHost(noOwnerDir), { clock });
    try {
      await joinAs(noOwnerRuntime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "n-a" });
      const denied = await command(noOwnerRuntime, "n-a", PLAYER_A, "freeze", { frozen: true }, clock);
      assert.equal(denied.ok, false);
      if (!denied.ok) assert.equal(denied.code, "not_owner");
    } finally {
      await noOwnerRuntime.dispose();
    }
  } finally {
    await runtime.dispose();
  }
});

test("kick disconnects and announces leave; ban rejects joins and persists across restart; unban restores joins", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { moderation: { ownerPubkeys: [PLAYER_A] } });
  let runtime: Runtime | undefined = await openRuntime(host, { clock });
  let reopened: Runtime | undefined;
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });
    transportC.messages.length = 0;

    const kicked = await command(runtime, "s-a", PLAYER_A, "kick", { pubkey: PLAYER_B, reason: "cool off" }, clock);
    assert.equal(kicked.ok, true);
    if (!kicked.ok) return;
    assert.deepEqual(kicked.result, { ok: true, kicked: true, pubkey: PLAYER_B });
    assert.deepEqual(transportB.closed, { code: 4001, reason: "cool off" });
    assert.ok(
      presenceOf(transportC).some((event) => event.action === "left" && event.pubkey === PLAYER_B && event.name === "Ben"),
    );
    assert.equal(runtime.playerCount, 2);

    // Kick does not ban: Ben can rejoin with a fresh proof.
    const transportB2 = new MockTransport();
    const rejoined = await joinAs(runtime, transportB2, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b2" });
    assert.deepEqual(rejoined.result, { ok: true });
    transportC.messages.length = 0;

    // Ban persists and disconnects the active session.
    const banned = await command(runtime, "s-a", PLAYER_A, "ban", { pubkey: PLAYER_B, reason: "harassment" }, clock);
    assert.equal(banned.ok, true);
    if (!banned.ok) return;
    assert.deepEqual(banned.result, { ok: true, banned: true, pubkey: PLAYER_B });
    assert.deepEqual(transportB2.closed, { code: 4001, reason: "harassment" });
    assert.ok(presenceOf(transportC).some((event) => event.action === "left" && event.pubkey === PLAYER_B));
    assert.equal(runtime.safetySnapshot().bans[PLAYER_B]?.reason, "harassment");

    const proofsBefore = runtime.ledger.authProofCount;
    const blockedJoin = await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock);
    assert.deepEqual(blockedJoin.result, { ok: false, reason: "banned" });
    assert.equal(runtime.ledger.authProofCount, proofsBefore);

    const entriesBeforeRestart = await ownerAudit(runtime, "s-a", PLAYER_A, clock);
    assert.ok(entriesBeforeRestart.some((entry) => entry.kind === "kick" && entry.targetPubkey === PLAYER_B));
    assert.ok(entriesBeforeRestart.some((entry) => entry.kind === "ban" && entry.targetPubkey === PLAYER_B));

    // Restart: the ban and the audit log are loaded from the safety sidecar.
    await runtime.dispose();
    runtime = undefined;
    reopened = await openRuntime(host, { clock });
    const proofsAfterRestart = reopened.ledger.authProofCount;
    const stillBanned = await joinAs(reopened, new MockTransport(), PLAYER_B_KEYS, "Ben", clock);
    assert.deepEqual(stillBanned.result, { ok: false, reason: "banned" });
    assert.equal(reopened.ledger.authProofCount, proofsAfterRestart);

    const transportA2 = new MockTransport();
    await joinAs(reopened, transportA2, PLAYER_A_KEYS, "Ada", clock, { sessionId: "r-a" });
    const entriesAfterRestart = await ownerAudit(reopened, "r-a", PLAYER_A, clock);
    for (const entry of entriesBeforeRestart) {
      assert.ok(
        entriesAfterRestart.some((candidate) => JSON.stringify(candidate) === JSON.stringify(entry)),
        `missing audit entry after restart: ${JSON.stringify(entry)}`,
      );
    }

    // Unban restores joining.
    const unbanned = await command(reopened, "r-a", PLAYER_A, "unban", { pubkey: PLAYER_B }, clock);
    assert.equal(unbanned.ok, true);
    if (!unbanned.ok) return;
    assert.deepEqual(unbanned.result, { ok: true, banned: false, pubkey: PLAYER_B });
    const transportB3 = new MockTransport();
    const joinedAfterUnban = await joinAs(reopened, transportB3, PLAYER_B_KEYS, "Ben", clock, { sessionId: "r-b" });
    assert.deepEqual(joinedAfterUnban.result, { ok: true });
  } finally {
    await runtime?.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

test("frozen world rejects edits, rollbacks, plan apply, invites, emotes, reacts and chat for non-owners but allows movement, reads and owner restore", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { moderation: { ownerPubkeys: [PLAYER_A] } });
  let runtime: Runtime | undefined = await openRuntime(host, { clock });
  let reopened: Runtime | undefined;
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });

    const placed = await command(runtime, "s-b", PLAYER_B, "submitPrompt", { text: "place bench at 4 -3" }, clock);
    assert.equal(placed.ok, true);
    assert.equal((placed as any).revision, 1);
    clock.advanceSeconds(1);
    const planned = await command(runtime, "s-b", PLAYER_B, "planPrompt", { text: "place cube at 2 2" }, clock);
    assert.equal(planned.ok, true);
    if (!planned.ok) return;
    const planId = (planned.result as unknown as { plan: { planId: string } }).plan.planId;

    const frozen = await command(runtime, "s-a", PLAYER_A, "freeze", { frozen: true, reason: "griefing" }, clock);
    assert.equal(frozen.ok, true);
    if (!frozen.ok) return;
    assert.deepEqual(frozen.result, { ok: true, frozen: true, reason: "griefing" });
    assert.equal(runtime.isFrozen(), true);

    transportB.messages.length = 0;
    const blocked: Array<[string, unknown]> = [
      ["chat", { text: "hello" }],
      ["emote", { emote: "wave" }],
      ["react", { emoji: "🔥" }],
      ["edit", { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] }],
      ["submitPrompt", { text: "place cube at 1 1" }],
      ["rollback", { toRevision: 0 }],
      ["applyPlan", { planId }],
      ["createInvite", {}],
    ];
    for (const [type, payload] of blocked) {
      clock.advanceSeconds(1);
      const result = await command(runtime, "s-b", PLAYER_B, type, payload, clock);
      assert.equal(result.ok, false, type);
      if (!result.ok) {
        assert.equal(result.code, "world_frozen", type);
        assert.equal((result as any).reason, "world_frozen", type);
        assert.match(result.error, /frozen/i);
      }
    }
    assert.equal(transportB.events().length, 0);
    assert.equal(runtime.state.revision, 1);

    // Movement and reads still work for the non-owner.
    clock.advanceSeconds(0.1);
    const moved = await command(runtime, "s-b", PLAYER_B, "move", { x: 5, z: 5 }, clock);
    assert.equal(moved.ok, true);
    const portal = await command(runtime, "s-b", PLAYER_B, "enterPortal", { portalId: "portal-arena" }, clock);
    assert.equal(portal.ok, true);
    const readPlan = await command(runtime, "s-b", PLAYER_B, "getPlan", { planId }, clock);
    assert.equal(readPlan.ok, true);
    // Plan preview is read-only and stays available; only plan-apply is blocked.
    const preview = await command(runtime, "s-b", PLAYER_B, "planPrompt", { text: "place cube at 3 3" }, clock);
    assert.equal(preview.ok, true);

    // Owner can still restore (rollback) and unfreeze while frozen.
    const ownerRollback = await command(runtime, "s-a", PLAYER_A, "rollback", { toRevision: 0 }, clock);
    assert.equal(ownerRollback.ok, true);
    if (ownerRollback.ok) assert.equal((ownerRollback as any).revision, 2);
    assert.deepEqual(runtime.state.props, []);
    const ownerChat = await command(runtime, "s-a", PLAYER_A, "chat", { text: "owner still speaks" }, clock);
    assert.equal(ownerChat.ok, true);

    const unfrozen = await command(runtime, "s-a", PLAYER_A, "freeze", { frozen: false, reason: "resolved" }, clock);
    assert.equal(unfrozen.ok, true);
    if (!unfrozen.ok) return;
    assert.deepEqual(unfrozen.result, { ok: true, frozen: false, reason: "resolved" });
    assert.equal(runtime.isFrozen(), false);

    clock.advanceSeconds(1);
    const editAgain = await command(
      runtime,
      "s-b",
      PLAYER_B,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] },
      clock,
    );
    assert.equal(editAgain.ok, true);
    if (editAgain.ok) assert.equal((editAgain as any).revision, 3);
    const chatAgain = await command(runtime, "s-b", PLAYER_B, "chat", { text: "unfrozen" }, clock);
    assert.equal(chatAgain.ok, true);

    // Freeze state persists across restart.
    const frozenAgain = await command(runtime, "s-a", PLAYER_A, "freeze", { frozen: true, reason: "again" }, clock);
    assert.equal(frozenAgain.ok, true);
    await runtime.dispose();
    runtime = undefined;
    reopened = await openRuntime(host, { clock });
    assert.equal(reopened.isFrozen(), true);
    await joinAs(reopened, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "r-a" });
    await joinAs(reopened, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "r-b" });
    const stillFrozen = await command(
      reopened,
      "r-b",
      PLAYER_B,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 2, z: 2 } }] },
      clock,
    );
    assert.equal(stillFrozen.ok, false);
    if (!stillFrozen.ok) assert.equal(stillFrozen.code, "world_frozen");
    const ownerUnfreeze = await command(reopened, "r-a", PLAYER_A, "freeze", { frozen: false }, clock);
    assert.equal(ownerUnfreeze.ok, true);
  } finally {
    await runtime?.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

test("chat filter rejects or redacts PII, URL and word-list patterns with chat_filtered", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const runtime = await openRuntime(buildHost(dir), { clock });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    transportA.messages.length = 0;
    transportB.messages.length = 0;

    const blocked: Array<[string, string]> = [
      ["call me at 1234567890", "digits"],
      ["email me at test@example.com", "email"],
      ["visit https://spam.example/x", "url"],
      ["visit www.spam.example", "url"],
      ["you are an asshole", "word"],
    ];
    for (const [text, category] of blocked) {
      const result = await command(runtime, "s-a", PLAYER_A, "chat", { text }, clock);
      assert.equal(result.ok, false, text);
      if (!result.ok) {
        assert.equal(result.code, "chat_filtered", text);
        assert.equal((result as any).reason, "chat_filtered", text);
        assert.ok(result.error.includes(category), `${text} -> ${result.error}`);
      }
    }
    assert.equal(transportA.events().length, 0);
    assert.equal(transportB.events().length, 0);

    // A rejected filtered message does not consume the chat rate limit.
    const clean = await command(runtime, "s-a", PLAYER_A, "chat", { text: "hello there" }, clock);
    assert.equal(clean.ok, true);
    assert.equal(eventsOf(transportB, HUB_CHAT_EVENT).length, 1);
    assert.equal(eventsOf(transportB, HUB_CHAT_EVENT)[0]!.data.text, "hello there");
  } finally {
    await runtime.dispose();
  }

  // Redact mode replaces matches with [redacted] and broadcasts the redacted text.
  const redactDir = await tempDir(t);
  const redactClock = makeClock();
  const redactRuntime = await openRuntime(buildHost(redactDir, { moderation: { chatFilter: "redact" } }), {
    clock: redactClock,
  });
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(redactRuntime, transportA, PLAYER_A_KEYS, "Ada", redactClock, { sessionId: "s-a" });
    await joinAs(redactRuntime, transportB, PLAYER_B_KEYS, "Ben", redactClock, { sessionId: "s-b" });
    transportB.messages.length = 0;
    const redacted = await command(
      redactRuntime,
      "s-a",
      PLAYER_A,
      "chat",
      { text: "mail me at test@example.com or 1234567890, shit happens" },
      redactClock,
    );
    assert.equal(redacted.ok, true);
    if (!redacted.ok) return;
    const expected = "mail me at [redacted] or [redacted], [redacted] happens";
    assert.equal((redacted.result as unknown as { text: string }).text, expected);
    assert.equal(eventsOf(transportB, HUB_CHAT_EVENT)[0]!.data.text, expected);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT)[0]!.data.text, expected);
  } finally {
    await redactRuntime.dispose();
  }

  // Off mode leaves text untouched; a custom word list replaces the default list.
  const offDir = await tempDir(t);
  const offClock = makeClock();
  const offRuntime = await openRuntime(
    buildHost(offDir, { moderation: { chatFilter: "off", chatBlockedWords: ["pineapple"] } }),
    { clock: offClock },
  );
  try {
    await joinAs(offRuntime, new MockTransport(), PLAYER_A_KEYS, "Ada", offClock, { sessionId: "s-a" });
    const raw = await command(offRuntime, "s-a", PLAYER_A, "chat", { text: "test@example.com 1234567890 shit" }, offClock);
    assert.equal(raw.ok, true);
  } finally {
    await offRuntime.dispose();
  }

  const customDir = await tempDir(t);
  const customClock = makeClock();
  const customRuntime = await openRuntime(
    buildHost(customDir, { moderation: { chatBlockedWords: ["pineapple"] } }),
    { clock: customClock },
  );
  try {
    await joinAs(customRuntime, new MockTransport(), PLAYER_A_KEYS, "Ada", customClock, { sessionId: "s-a" });
    const custom = await command(customRuntime, "s-a", PLAYER_A, "chat", { text: "I like pineapple" }, customClock);
    assert.equal(custom.ok, false);
    if (!custom.ok) assert.equal(custom.code, "chat_filtered");
    customClock.advanceSeconds(1);
    const notDefault = await command(customRuntime, "s-a", PLAYER_A, "chat", { text: "asshole" }, customClock);
    assert.equal(notDefault.ok, true);
  } finally {
    await customRuntime.dispose();
  }

  // Pure helper behavior for every mode.
  assert.deepEqual(filterChatText("1234567", { mode: "reject", blockedWords: [] }), {
    ok: false,
    code: "chat_filtered",
    error: "Chat message blocked by the chat filter (digits).",
    categories: ["digits"],
  });
  assert.deepEqual(filterChatText("123456", { mode: "reject", blockedWords: [] }), {
    ok: true,
    text: "123456",
    filtered: false,
    categories: [],
  });
  assert.equal(CHAT_FILTER_MODES.includes("reject"), true);
  assert.equal(REPORT_TARGET_TYPES.includes("prop"), true);
  assert.equal(REPORT_REASONS.includes("harassment"), true);
});

test("audit log records every safety action, supports limit/since, persists across restart and is bounded append-only", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, { moderation: { ownerPubkeys: [PLAYER_A] } });
  let runtime: Runtime | undefined = await openRuntime(host, { clock });
  let reopened: Runtime | undefined;
  try {
    const transportA = new MockTransport();
    const transportB = new MockTransport();
    const transportC = new MockTransport();
    await joinAs(runtime, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });

    // report
    assert.equal(
      (await command(runtime, "s-c", PLAYER_C, "report", { targetType: "player", targetId: PLAYER_B, reason: "spam" }, clock))
        .ok,
      true,
    );
    // mute / unmute / block / unblock
    assert.equal((await command(runtime, "s-a", PLAYER_A, "mute", { pubkey: PLAYER_B }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "unmute", { pubkey: PLAYER_B }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "block", { pubkey: PLAYER_B }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "unblock", { pubkey: PLAYER_B }, clock)).ok, true);
    // edit / rollback / plan apply / invite create
    assert.equal(
      (await command(runtime, "s-b", PLAYER_B, "submitPrompt", { text: "place bench at 4 -3" }, clock)).ok,
      true,
    );
    assert.equal((await command(runtime, "s-b", PLAYER_B, "rollback", { toRevision: 0 }, clock)).ok, true);
    clock.advanceSeconds(1);
    const planned = await command(runtime, "s-b", PLAYER_B, "planPrompt", { text: "place cube at 2 2" }, clock);
    assert.equal(planned.ok, true);
    if (!planned.ok) return;
    const planId = (planned.result as unknown as { plan: { planId: string } }).plan.planId;
    assert.equal((await command(runtime, "s-b", PLAYER_B, "applyPlan", { planId }, clock)).ok, true);
    assert.equal((await command(runtime, "s-b", PLAYER_B, "createInvite", {}, clock)).ok, true);
    // freeze / unfreeze
    assert.equal((await command(runtime, "s-a", PLAYER_A, "freeze", { frozen: true, reason: "calm" }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "freeze", { frozen: false }, clock)).ok, true);
    // kick / ban / unban
    assert.equal((await command(runtime, "s-a", PLAYER_A, "kick", { pubkey: PLAYER_C, reason: "go" }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "ban", { pubkey: PLAYER_C, reason: "bye" }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "unban", { pubkey: PLAYER_C }, clock)).ok, true);
    // leave (normal leave)
    clock.advanceSeconds(5);
    await runtime.leaveSession("s-b");

    const all = await ownerAudit(runtime, "s-a", PLAYER_A, clock);
    const kinds = new Set(all.map((entry) => entry.kind));
    for (const kind of AUDIT_KINDS) {
      assert.ok(kinds.has(kind), `audit log is missing kind ${kind}`);
    }
    for (const entry of all) {
      assert.equal(typeof entry.at, "number");
      assert.equal(typeof entry.kind, "string");
      assert.match(entry.actorPubkey, /^[0-9a-f]{64}$/);
      assert.equal(typeof entry.detail, "string");
    }
    const find = (kind: string, actor: string) =>
      all.find((entry) => entry.kind === kind && entry.actorPubkey === actor);
    assert.equal(find("edit", PLAYER_B)?.detail, "revision 1");
    assert.equal(find("rollback", PLAYER_B)?.detail, "revision 2; rollbackOf 0");
    assert.ok(find("plan_apply", PLAYER_B)?.detail.includes(planId));
    assert.equal(find("invite_create", PLAYER_B)?.detail, `expires ${NOW + 1 + 600}`);
    assert.equal(find("report", PLAYER_C)?.targetPubkey, PLAYER_B);
    assert.equal(find("mute", PLAYER_A)?.targetPubkey, PLAYER_B);
    assert.equal(find("unmute", PLAYER_A)?.targetPubkey, PLAYER_B);
    assert.equal(find("block", PLAYER_A)?.targetPubkey, PLAYER_B);
    assert.equal(find("unblock", PLAYER_A)?.targetPubkey, PLAYER_B);
    assert.equal(find("freeze", PLAYER_A)?.detail, "calm");
    assert.equal(find("unfreeze", PLAYER_A)?.detail, "unfrozen");
    assert.equal(find("kick", PLAYER_A)?.targetPubkey, PLAYER_C);
    assert.equal(find("ban", PLAYER_A)?.targetPubkey, PLAYER_C);
    assert.equal(find("unban", PLAYER_A)?.targetPubkey, PLAYER_C);
    assert.equal(find("leave", PLAYER_B)?.detail, "left");
    assert.ok(find("join", PLAYER_A));
    assert.ok(find("join", PLAYER_B));
    assert.ok(find("join", PLAYER_C));

    // limit returns the newest N entries in append order.
    const limited = await command(runtime, "s-a", PLAYER_A, "auditLog", { limit: 2 }, clock);
    assert.equal(limited.ok, true);
    if (limited.ok) {
      const entries = (limited.result as unknown as { entries: HubAuditEntry[] }).entries;
      assert.deepEqual(entries, all.slice(-2));
      assert.equal((limited as any).entries.length, 2);
    }
    // since filters by Unix seconds (inclusive).
    const since = NOW + 6;
    const sinceEntries = await ownerAudit(runtime, "s-a", PLAYER_A, clock, { since });
    assert.equal(sinceEntries.length, 1);
    assert.equal(sinceEntries[0]!.kind, "leave");
    assert.equal(sinceEntries[0]!.at, since);
    // Invalid auditLog payloads are rejected.
    for (const payload of [{ limit: 0 }, { limit: 999999 }, { since: -1 }, { limit: 1.5 }, { limit: "2" }]) {
      const invalid = await command(runtime, "s-a", PLAYER_A, "auditLog", payload, clock);
      assert.equal(invalid.ok, false, JSON.stringify(payload));
      if (!invalid.ok) assert.equal(invalid.code, "invalid_payload");
    }

    // Restart: entries persist and new entries append after them without rewriting earlier ones.
    await runtime.dispose();
    runtime = undefined;
    reopened = await openRuntime(host, { clock });
    const transportA2 = new MockTransport();
    await joinAs(reopened, transportA2, PLAYER_A_KEYS, "Ada", clock, { sessionId: "r-a" });
    const afterRestart = await ownerAudit(reopened, "r-a", PLAYER_A, clock);
    assert.equal(afterRestart.length, all.length + 1);
    assert.deepEqual(afterRestart.slice(0, all.length), all);
    assert.equal(afterRestart[afterRestart.length - 1]!.kind, "join");
    assert.equal(afterRestart[afterRestart.length - 1]!.actorPubkey, PLAYER_A);
  } finally {
    await runtime?.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }

  // Bounded ring: oldest entries are dropped once auditLimit is reached; retained entries are untouched.
  const ringDir = await tempDir(t);
  const ringClock = makeClock();
  const ringHost = buildHost(ringDir, { moderation: { ownerPubkeys: [PLAYER_A], auditLimit: 3 } });
  const ring = await openRuntime(ringHost, { clock: ringClock });
  try {
    await joinAs(ring, new MockTransport(), PLAYER_A_KEYS, "Ada", ringClock, { sessionId: "s-a" });
    await joinAs(ring, new MockTransport(), PLAYER_B_KEYS, "Ben", ringClock, { sessionId: "s-b" });
    await joinAs(ring, new MockTransport(), PLAYER_C_KEYS, "Cara", ringClock, { sessionId: "s-c" });
    const firstThree = await ownerAudit(ring, "s-a", PLAYER_A, ringClock);
    assert.deepEqual(
      firstThree.map((entry) => entry.kind),
      ["join", "join", "join"],
    );
    ringClock.advanceSeconds(1);
    await ring.leaveSession("s-b");
    const afterLeave = await ownerAudit(ring, "s-a", PLAYER_A, ringClock);
    assert.equal(afterLeave.length, 3);
    assert.deepEqual(
      afterLeave.map((entry) => entry.kind),
      ["join", "join", "leave"],
    );
    // Retained entries are byte-for-byte the same objects as before the trim (append-only).
    assert.deepEqual(afterLeave.slice(0, 2), firstThree.slice(1));
    ringClock.advanceSeconds(1);
    await ring.leaveSession("s-c");
    const afterSecondLeave = await ownerAudit(ring, "s-a", PLAYER_A, ringClock);
    assert.deepEqual(
      afterSecondLeave.map((entry) => entry.kind),
      ["join", "leave", "leave"],
    );
    assert.deepEqual(afterSecondLeave.slice(0, 2), afterLeave.slice(1));
    const saved = JSON.parse(await readFile(safetyPath(ringDir), "utf8")) as HubSafetyState;
    assert.equal(saved.audit.length, 3);
    assert.deepEqual(saved.audit, afterSecondLeave);
    assert.equal(validateHubSafetyState(saved), true);
  } finally {
    await ring.dispose();
  }
});

test("safety state (mutes, blocks, bans, auto-mutes, freeze, audit) persists across restart next to the save", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    moderation: { ownerPubkeys: [PLAYER_A], autoMuteReports: 2, autoMuteSeconds: 120, reportIntervalMs: 0 },
  });
  let runtime: Runtime | undefined = await openRuntime(host, { clock });
  let reopened: Runtime | undefined;
  try {
    await joinAs(runtime, new MockTransport(), PLAYER_A_KEYS, "Ada", clock, { sessionId: "s-a" });
    await joinAs(runtime, new MockTransport(), PLAYER_B_KEYS, "Ben", clock, { sessionId: "s-b" });
    await joinAs(runtime, new MockTransport(), PLAYER_C_KEYS, "Cara", clock, { sessionId: "s-c" });
    assert.equal((await command(runtime, "s-a", PLAYER_A, "mute", { pubkey: PLAYER_B }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "block", { pubkey: PLAYER_C }, clock)).ok, true);
    assert.equal(
      (await command(runtime, "s-a", PLAYER_A, "report", { targetType: "player", targetId: PLAYER_B, reason: "spam" }, clock))
        .ok,
      true,
    );
    assert.equal(
      (await command(runtime, "s-c", PLAYER_C, "report", { targetType: "player", targetId: PLAYER_B, reason: "spam" }, clock))
        .ok,
      true,
    );
    assert.equal((await command(runtime, "s-a", PLAYER_A, "freeze", { frozen: true, reason: "incident" }, clock)).ok, true);
    assert.equal((await command(runtime, "s-a", PLAYER_A, "ban", { pubkey: PLAYER_C, reason: "alt" }, clock)).ok, true);

    const saved = JSON.parse(await readFile(safetyPath(dir), "utf8")) as HubSafetyState;
    assert.equal(saved.version, SAFETY_VERSION);
    assert.deepEqual(saved.mutes[PLAYER_A], [PLAYER_B]);
    assert.deepEqual(saved.blocks[PLAYER_A], [PLAYER_C]);
    assert.equal(saved.autoMutes[PLAYER_B]?.reportCount, 2);
    assert.equal(saved.autoMutes[PLAYER_B]?.until, NOW + 120);
    assert.equal(saved.bans[PLAYER_C]?.reason, "alt");
    assert.equal(saved.freeze.frozen, true);
    assert.equal(saved.freeze.reason, "incident");
    assert.ok(saved.audit.length >= 7);
    assert.equal(validateHubSafetyState(saved), true);
    // The safety sidecar sits next to the world save.
    await access(path.join(dir, "worlds", "commons.json"));
    await access(safetyPath(dir));

    await runtime.dispose();
    runtime = undefined;
    reopened = await openRuntime(host, { clock });
    assert.equal(reopened.isFrozen(), true);
    const loaded = reopened.safetySnapshot();
    assert.deepEqual(loaded.mutes[PLAYER_A], [PLAYER_B]);
    assert.deepEqual(loaded.blocks[PLAYER_A], [PLAYER_C]);
    assert.equal(loaded.bans[PLAYER_C]?.reason, "alt");
    assert.equal(loaded.autoMutes[PLAYER_B]?.until, NOW + 120);

    const transportA = new MockTransport();
    const transportB = new MockTransport();
    await joinAs(reopened, transportA, PLAYER_A_KEYS, "Ada", clock, { sessionId: "r-a" });
    await joinAs(reopened, transportB, PLAYER_B_KEYS, "Ben", clock, { sessionId: "r-b" });
    const banned = await joinAs(reopened, new MockTransport(), PLAYER_C_KEYS, "Cara", clock);
    assert.deepEqual(banned.result, { ok: false, reason: "banned" });

    // Auto-mute still applies after restart; movement still works.
    const mutedChat = await command(reopened, "r-b", PLAYER_B, "chat", { text: "still muted" }, clock);
    assert.equal(mutedChat.ok, false);
    if (!mutedChat.ok) assert.equal(mutedChat.code, "muted");
    const moved = await command(reopened, "r-b", PLAYER_B, "move", { x: 2, z: 2 }, clock);
    assert.equal(moved.ok, true);

    // Freeze still blocks a non-muted non-owner (new player Dee).
    const transportD = new MockTransport();
    const deeKeys = generateServerKeypair();
    await joinAs(reopened, transportD, deeKeys, "Dee", clock, { sessionId: "r-d" });
    const frozenEdit = await command(
      reopened,
      "r-d",
      deeKeys.pubkey,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] },
      clock,
    );
    assert.equal(frozenEdit.ok, false);
    if (!frozenEdit.ok) assert.equal(frozenEdit.code, "world_frozen");
    assert.equal((await command(reopened, "r-a", PLAYER_A, "freeze", { frozen: false }, clock)).ok, true);
    clock.advanceSeconds(1);
    const editAfterUnfreeze = await command(
      reopened,
      "r-d",
      deeKeys.pubkey,
      "edit",
      { ops: [{ op: "placeProp", prop: { kind: "cube", x: 1, z: 1 } }] },
      clock,
    );
    assert.equal(editAfterUnfreeze.ok, true);

    // Unmute + unblock + unban restore normal behavior; the auto-mute lapses after T.
    assert.equal((await command(reopened, "r-a", PLAYER_A, "unmute", { pubkey: PLAYER_B }, clock)).ok, true);
    assert.equal((await command(reopened, "r-a", PLAYER_A, "unblock", { pubkey: PLAYER_C }, clock)).ok, true);
    assert.equal((await command(reopened, "r-a", PLAYER_A, "unban", { pubkey: PLAYER_C }, clock)).ok, true);
    const transportC = new MockTransport();
    const joinedC = await joinAs(reopened, transportC, PLAYER_C_KEYS, "Cara", clock, { sessionId: "r-c" });
    assert.deepEqual(joinedC.result, { ok: true });
    assert.ok(transportA.latest("world:interest").players.some((player: any) => player.pubkey === PLAYER_C));
    clock.advanceSeconds(120);
    const chatAfterExpiry = await command(reopened, "r-b", PLAYER_B, "chat", { text: "hello again" }, clock);
    assert.equal(chatAfterExpiry.ok, true);
    assert.equal(eventsOf(transportA, HUB_CHAT_EVENT).length, 1);
    assert.equal(reopened.isMuted(PLAYER_B), false);
  } finally {
    await runtime?.dispose().catch(() => undefined);
    await reopened?.dispose().catch(() => undefined);
  }
});

test("tampered or invalid safety sidecars are refused on open and release the lock", async (t) => {
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir);
  const runtime = await openRuntime(host, { clock });
  await runtime.dispose();

  await mkdir(path.join(dir, "worlds"), { recursive: true });
  const tampered = {
    version: SAFETY_VERSION,
    reports: [],
    mutes: {},
    blocks: {},
    autoMutes: {},
    bans: { nope: { pubkey: "nope", reason: "x", at: NOW, by: PLAYER_A } },
    freeze: { frozen: false },
    audit: [],
  };
  await writeFile(safetyPath(dir), `${JSON.stringify(tampered)}\n`, "utf8");
  await assert.rejects(openRuntime(host, { clock }), /safety state .* failed validation|failed validation/);
  await assert.rejects(access(path.join(dir, "worlds", "commons.lock")), /ENOENT/);
  assert.equal(validateHubSafetyState(tampered), false);
});

test("moderation config resolves defaults, env overrides, config precedence and validation errors", async (t) => {
  const dir = await tempDir(t);
  const base: HubHostConfig = {
    serverId: "hub-host",
    url: "http://127.0.0.1:4300",
    dataDir: dir,
    keypair: generateServerKeypair(),
  };
  const defaults = resolveHostConfig(base);
  assert.deepEqual(defaults.moderation, {
    ownerPubkeys: [],
    autoMuteReports: DEFAULT_AUTO_MUTE_REPORTS,
    autoMuteSeconds: DEFAULT_AUTO_MUTE_SECONDS,
    chatFilter: DEFAULT_CHAT_FILTER,
    chatBlockedWords: [...DEFAULT_CHAT_BLOCKED_WORDS],
    auditLimit: DEFAULT_AUDIT_LIMIT,
    reportIntervalMs: DEFAULT_REPORT_INTERVAL_MS,
  });
  assert.equal(defaults.moderation.autoMuteReports, 3);
  assert.equal(defaults.moderation.autoMuteSeconds, 600);
  assert.equal(defaults.moderation.chatFilter, "reject");
  assert.equal(defaults.moderation.auditLimit, 500);
  assert.equal(defaults.moderation.reportIntervalMs, 1000);

  const env = {
    HUB_OWNER_PUBKEYS: `${PLAYER_A.toUpperCase()}, ${PLAYER_B}, ${PLAYER_A}`,
    HUB_AUTO_MUTE_REPORTS: "2",
    HUB_AUTO_MUTE_SECONDS: "30",
    HUB_CHAT_FILTER: "redact",
    HUB_CHAT_BLOCKED_WORDS: "BadWord, spam, badword",
    HUB_AUDIT_LIMIT: "42",
    HUB_REPORT_INTERVAL_MS: "250",
  } as unknown as NodeJS.ProcessEnv;
  const fromEnv = resolveHostConfig(base, env);
  assert.deepEqual(fromEnv.moderation, {
    ownerPubkeys: [PLAYER_A, PLAYER_B],
    autoMuteReports: 2,
    autoMuteSeconds: 30,
    chatFilter: "redact",
    chatBlockedWords: ["badword", "spam"],
    auditLimit: 42,
    reportIntervalMs: 250,
  });

  // Config wins over env when both are set; explicit [] disables words/owners.
  const fromConfig = resolveHostConfig(
    {
      ...base,
      moderation: {
        ownerPubkeys: [PLAYER_C],
        autoMuteReports: 5,
        autoMuteSeconds: 90,
        chatFilter: "off",
        chatBlockedWords: [],
        auditLimit: 10,
        reportIntervalMs: 0,
      },
    },
    env,
  );
  assert.deepEqual(fromConfig.moderation, {
    ownerPubkeys: [PLAYER_C],
    autoMuteReports: 5,
    autoMuteSeconds: 90,
    chatFilter: "off",
    chatBlockedWords: [],
    auditLimit: 10,
    reportIntervalMs: 0,
  });
  const emptyOwners = resolveHostConfig({ ...base, moderation: { ownerPubkeys: [] } }, env);
  assert.deepEqual(emptyOwners.moderation.ownerPubkeys, []);

  const invalidConfigs: Array<[Partial<HubHostConfig>, RegExp]> = [
    [{ moderation: "nope" as never }, /moderation must be an object/],
    [{ moderation: { ownerPubkeys: ["not-a-key"] } }, /moderation\.ownerPubkeys entries must be 64-character lowercase hex public keys/],
    [{ moderation: { ownerPubkeys: "nope" as never } }, /moderation\.ownerPubkeys must be an array/],
    [{ moderation: { autoMuteReports: 0 } }, /moderation\.autoMuteReports must be between 1 and 100/],
    [{ moderation: { autoMuteReports: 1.5 } }, /moderation\.autoMuteReports must be an integer/],
    [{ moderation: { autoMuteSeconds: 0 } }, /moderation\.autoMuteSeconds must be between 1 and 86400/],
    [{ moderation: { chatFilter: "ban" as never } }, /moderation\.chatFilter must be "reject", "redact" or "off"/],
    [{ moderation: { chatBlockedWords: "nope" as never } }, /moderation\.chatBlockedWords must be an array/],
    [{ moderation: { chatBlockedWords: [""] } }, /moderation\.chatBlockedWords must contain only non-empty strings/],
    [{ moderation: { chatBlockedWords: ["x".repeat(41)] } }, /moderation\.chatBlockedWords entries must be at most 40 characters/],
    [{ moderation: { auditLimit: 0 } }, /moderation\.auditLimit must be between 1 and 5000/],
    [{ moderation: { auditLimit: 5001 } }, /moderation\.auditLimit must be between 1 and 5000/],
    [{ moderation: { reportIntervalMs: -1 } }, /moderation\.reportIntervalMs must be between 0 and 60000/],
  ];
  for (const [override, pattern] of invalidConfigs) {
    assert.throws(() => resolveHostConfig({ ...base, ...override }), pattern);
  }
  const invalidEnvs: Array<[Record<string, string>, RegExp]> = [
    [{ HUB_OWNER_PUBKEYS: "not-a-key" }, /HUB_OWNER_PUBKEYS entries must be 64-character lowercase hex public keys/],
    [{ HUB_AUTO_MUTE_REPORTS: "0" }, /HUB_AUTO_MUTE_REPORTS must be between 1 and 100/],
    [{ HUB_AUTO_MUTE_SECONDS: "0" }, /HUB_AUTO_MUTE_SECONDS must be between 1 and 86400/],
    [{ HUB_CHAT_FILTER: "ban" }, /HUB_CHAT_FILTER must be "reject", "redact" or "off"/],
    [{ HUB_AUDIT_LIMIT: "0" }, /HUB_AUDIT_LIMIT must be between 1 and 5000/],
    [{ HUB_REPORT_INTERVAL_MS: "-1" }, /HUB_REPORT_INTERVAL_MS must be between 0 and 60000/],
  ];
  for (const [envOverride, pattern] of invalidEnvs) {
    assert.throws(
      () => resolveHostConfig(base, envOverride as unknown as NodeJS.ProcessEnv),
      pattern,
    );
  }
  assert.equal(ALLOW_ALL.isMuted(PLAYER_A), false);
});
