import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HUB_EMOTES,
  HUB_REACTIONS,
  type HubPresenceEventData,
} from "../src/protocol.ts";
import {
  EMOTE_LABELS,
  INVITE_JOIN_ERROR_CODES,
  buildInviteLink,
  createClickThrottle,
  describeInviteError,
  describeInviteJoinError,
  describePresence,
  describeSocialError,
  emoteLabel,
  eventDurationMs,
  isInviteJoinError,
  matchInviteJoinError,
  reactionLabel,
} from "../src/social.ts";

const PUBKEY_A = "a".repeat(64);
const PUBKEY_B = "b".repeat(64);

test("buildInviteLink matches the host format with host, world and invite", () => {
  assert.equal(
    buildInviteLink("http://localhost:3200", {
      hostUrl: "http://127.0.0.1:4200",
      worldId: "commons",
      token: "payload.sig",
    }),
    "http://localhost:3200/?host=http%3A%2F%2F127.0.0.1%3A4200&world=commons&invite=payload.sig",
  );
  assert.equal(
    buildInviteLink("http://127.0.0.1:3300", {
      worldId: "commons",
      token: "tok_en-1.abc",
    }),
    "http://127.0.0.1:3300/?world=commons&invite=tok_en-1.abc",
  );
  assert.equal(
    buildInviteLink("http://localhost:3200/hub/", {
      hostUrl: "https://hub.example:8443/base",
      worldId: "garden",
      token: "t",
    }),
    "http://localhost:3200/hub/?host=https%3A%2F%2Fhub.example%3A8443%2Fbase&world=garden&invite=t",
  );
});

test("describeInviteError maps host invite failures to readable copy", () => {
  assert.equal(
    describeInviteError("invite_rate_limited"),
    "One moment — try again in a few seconds",
  );
  assert.equal(
    describeInviteError("not_joined"),
    "Join the hub before inviting anyone.",
  );
  assert.equal(
    describeInviteError("invalid_payload"),
    "Could not create an invite link.",
  );
  assert.equal(
    describeInviteError("weird_code", "The host said no."),
    "The host said no.",
  );
  assert.equal(
    describeInviteError(undefined, undefined),
    "Could not create an invite link.",
  );
  assert.equal(
    describeInviteError("invite_rate_limited", "raw host message"),
    "One moment — try again in a few seconds",
  );
});

test("invite join errors map to readable copy and are recognised in SDK errors", () => {
  assert.deepEqual(
    [...INVITE_JOIN_ERROR_CODES],
    [
      "invite_invalid",
      "invite_expired",
      "invite_wrong_world",
      "invite_wrong_server",
      "invite_wrong_shard",
      "invite_unknown",
      "invite_superseded",
    ],
  );
  for (const code of INVITE_JOIN_ERROR_CODES) {
    const copy = describeInviteJoinError(code);
    assert.ok(copy.length > 0, code);
    assert.ok(copy.toLowerCase().includes("invite"), code);
    assert.equal(isInviteJoinError(code), true);
  }
  assert.equal(
    describeInviteJoinError("invite_expired").includes("expired"),
    true,
  );
  assert.equal(
    describeInviteJoinError("invite_invalid").includes("valid"),
    true,
  );
  assert.equal(
    describeInviteJoinError("invite_superseded").includes("newer"),
    true,
  );
  assert.equal(
    describeInviteJoinError("invite_wrong_world").includes("different hub"),
    true,
  );
  assert.equal(isInviteJoinError("invite_invalidx"), false);
  assert.equal(isInviteJoinError(null), false);

  assert.equal(matchInviteJoinError("invite_invalid"), "invite_invalid");
  assert.equal(
    matchInviteJoinError(new Error("invite_expired")),
    "invite_expired",
  );
  assert.equal(
    matchInviteJoinError(new Error("join refused: invite_wrong_world")),
    "invite_wrong_world",
  );
  assert.equal(
    matchInviteJoinError({ code: "invite_unknown", message: "nope" }),
    "invite_unknown",
  );
  assert.equal(
    matchInviteJoinError({ reason: "invite_wrong_shard" }),
    "invite_wrong_shard",
  );
  assert.equal(matchInviteJoinError("Connection lost"), null);
  assert.equal(matchInviteJoinError("not_invite_invalid_thing"), null);
  assert.equal(matchInviteJoinError(null), null);
  assert.equal(matchInviteJoinError({}), null);
});

test("describePresence renders joined, left, welcome and own-invite lines", () => {
  const base = { pubkey: PUBKEY_B, name: "Bob", at: 10 };
  const joined: HubPresenceEventData = { action: "joined", ...base };
  assert.equal(describePresence(joined, PUBKEY_A), "Bob joined");

  const welcome: HubPresenceEventData = {
    action: "joined",
    ...base,
    welcome: true,
  };
  assert.equal(describePresence(welcome, PUBKEY_A), "Welcome, Bob");

  const ownInvite: HubPresenceEventData = {
    action: "joined",
    ...base,
    welcome: true,
    viaInvite: "Alice",
    inviterPubkey: PUBKEY_A,
  };
  assert.equal(
    describePresence(ownInvite, PUBKEY_A),
    "Bob joined from your invite",
  );
  assert.equal(describePresence(ownInvite, PUBKEY_B), "Welcome, Bob");

  const otherInvite: HubPresenceEventData = {
    action: "joined",
    ...base,
    viaInvite: "Carol",
    inviterPubkey: "c".repeat(64),
  };
  assert.equal(describePresence(otherInvite, PUBKEY_A), "Bob joined");

  const left: HubPresenceEventData = { action: "left", ...base };
  assert.equal(describePresence(left, PUBKEY_A), "Bob left");
});

test("describeSocialError maps emote/react/rate-limit/muted failures", () => {
  assert.equal(
    describeSocialError("emote_unknown"),
    "That emote isn't available.",
  );
  assert.equal(
    describeSocialError("react_unknown"),
    "That reaction isn't available.",
  );
  assert.equal(
    describeSocialError("emote_rate_limited"),
    "Slow down a moment — try again.",
  );
  assert.equal(
    describeSocialError("react_rate_limited"),
    "Slow down a moment — try again.",
  );
  assert.equal(
    describeSocialError("muted"),
    "You are muted by a host moderator.",
  );
  assert.equal(
    describeSocialError("not_joined"),
    "Join the hub before doing that.",
  );
  assert.equal(
    describeSocialError("invalid_payload"),
    "That emote or reaction wasn't accepted.",
  );
  assert.equal(describeSocialError("other", "Host detail."), "Host detail.");
  assert.equal(
    describeSocialError(undefined, undefined),
    "That didn't go through.",
  );
  assert.equal(
    describeSocialError("muted", "You are muted by a host moderator."),
    "You are muted by a host moderator.",
  );
});

test("emote labels and reaction labels cover every allowlisted entry", () => {
  assert.deepEqual(
    HUB_EMOTES.map((emote) => emoteLabel(emote)),
    ["Wave", "Dance", "Cheer", "Sit", "Point"],
  );
  assert.deepEqual(EMOTE_LABELS, {
    wave: "Wave",
    dance: "Dance",
    cheer: "Cheer",
    sit: "Sit",
    point: "Point",
  });
  for (const emoji of HUB_REACTIONS) {
    assert.equal(reactionLabel(emoji), `React ${emoji}`);
  }
  assert.equal(reactionLabel("❤️"), "React ❤️");
});

test("createClickThrottle allows one click per interval and tracks remaining time", () => {
  let now = 1000;
  const throttle = createClickThrottle(600, () => now);
  assert.equal(throttle.tryAcquire(), true);
  assert.equal(throttle.tryAcquire(), false);
  assert.equal(throttle.remainingMs(), 600);
  now = 1300;
  assert.equal(throttle.tryAcquire(), false);
  assert.equal(throttle.remainingMs(), 300);
  now = 1599;
  assert.equal(throttle.tryAcquire(), false);
  now = 1600;
  assert.equal(throttle.remainingMs(), 0);
  assert.equal(throttle.tryAcquire(), true);
  assert.equal(throttle.tryAcquire(), false);
  throttle.reset();
  assert.equal(throttle.tryAcquire(), true);
});

test("eventDurationMs reads the host at/expiresAt span with defensive clamps", () => {
  assert.equal(eventDurationMs(100, 102), 2000);
  assert.equal(eventDurationMs(100, 100), 2000);
  assert.equal(eventDurationMs(102, 100), 2000);
  assert.equal(eventDurationMs(100, 100.01), 250);
  assert.equal(eventDurationMs(100, 500), 30_000);
  assert.equal(eventDurationMs(Number.NaN, 102, 1500), 1500);
});
