import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampToBounds,
  describePromptFailure,
  describeRevision,
  hubWorldInfoFromEntry,
  parseCommandResult,
  parseInterest,
  parseProp,
  parseWorldEvent,
  portalOutcome,
  promptOutcome,
  rollbackOutcome,
  type HubHistoryEntry,
} from "../src/protocol.ts";

const PUBKEY_A = "a".repeat(64);
const PUBKEY_B = "b".repeat(64);

const PROP = {
  id: "prop-1",
  kind: "bench",
  x: 4,
  z: -3,
  yaw: 90,
  scale: 1,
  color: "#8b5a2b",
};

const PORTAL = {
  id: "portal-arena",
  label: "The Arena",
  x: -10,
  z: 2,
  yaw: 45,
  target: {
    kind: "play",
    gameName: "arena-fps",
    url: "https://play.example/arena",
  },
};

const HISTORY: HubHistoryEntry[] = [
  {
    revision: 0,
    at: 1767312000,
    authorPubkey: PUBKEY_A,
    authorName: "Seed",
    opCount: 0,
  },
  {
    revision: 1,
    at: 1767312060,
    authorPubkey: PUBKEY_B,
    authorName: "Traveler",
    prompt: "place bench at 4 -3",
    opCount: 1,
  },
];

function interestPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    tick: 42,
    worldTimeSeconds: 4.2,
    serverTime: 1767312100,
    worldId: "commons",
    shardId: "main",
    self: { pubkey: PUBKEY_A, name: "Alice", x: 1, z: 2, yaw: 0 },
    players: [{ pubkey: PUBKEY_B, name: "Bob", x: -3, z: 5, yaw: 180 }],
    props: [PROP],
    portals: [PORTAL],
    revision: 1,
    history: HISTORY,
    ...overrides,
  };
}

test("parseInterest reads the full hub interest payload", () => {
  const parsed = parseInterest(interestPayload());
  assert.ok(parsed);
  assert.equal(parsed.worldId, "commons");
  assert.equal(parsed.tick, 42);
  assert.equal(parsed.revision, 1);
  assert.deepEqual(parsed.self, {
    pubkey: PUBKEY_A,
    name: "Alice",
    x: 1,
    z: 2,
    yaw: 0,
  });
  assert.equal(parsed.players.length, 1);
  assert.equal(parsed.players[0]?.name, "Bob");
  assert.equal(parsed.props.length, 1);
  assert.equal(parsed.props[0]?.kind, "bench");
  assert.equal(parsed.portals.length, 1);
  assert.equal(parsed.portals[0]?.target.gameName, "arena-fps");
  assert.equal(parsed.history.length, 2);
  assert.equal(parsed.history[1]?.prompt, "place bench at 4 -3");
});

test("parseInterest rejects a payload without a self view and tolerates bad rows", () => {
  assert.equal(parseInterest(null), null);
  assert.equal(parseInterest({ players: [] }), null);
  const parsed = parseInterest(
    interestPayload({
      players: [
        { pubkey: "bad" },
        { pubkey: PUBKEY_B, name: "Bob", x: 0, z: 0, yaw: 0 },
      ],
      props: [{ id: "x", kind: "dragon", x: 0, z: 0 }, PROP],
      portals: [{ id: "broken" }, PORTAL],
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.players.length, 2);
  assert.equal(parsed.props.length, 1);
  assert.equal(parsed.portals.length, 1);
});

test("parseProp validates kind, clamps scale and falls back on an invalid color", () => {
  const parsed = parseProp({ ...PROP, kind: "tree", scale: 99, color: "red" });
  assert.ok(parsed);
  assert.equal(parsed.kind, "tree");
  assert.equal(parsed.scale, 3);
  assert.equal(parsed.color, "#a8b3c7");
  assert.equal(parseProp({ ...PROP, kind: "not-a-kind" }), null);
  assert.equal(parseProp({ ...PROP, x: Number.NaN }), null);
});

test("parseWorldEvent accepts wrapped and flat chat/revision events", () => {
  const wrappedChat = parseWorldEvent({
    type: "hub:chat",
    data: { from: PUBKEY_A, name: "Alice", text: "hello", at: 1767312200 },
  });
  assert.ok(wrappedChat && wrappedChat.type === "hub:chat");
  assert.equal(wrappedChat.chat.text, "hello");
  assert.equal(wrappedChat.chat.from, PUBKEY_A);

  const flatChat = parseWorldEvent({
    type: "hub:chat",
    from: PUBKEY_B,
    name: "Bob",
    text: "hi",
    at: 1767312201,
  });
  assert.ok(flatChat && flatChat.type === "hub:chat");
  assert.equal(flatChat.chat.name, "Bob");

  const wrappedRevision = parseWorldEvent({
    type: "hub:revision",
    data: {
      revision: 4,
      authorPubkey: PUBKEY_A,
      authorName: "Alice",
      prompt: "undo",
      opCount: 1,
      rollbackOf: 2,
    },
  });
  assert.ok(wrappedRevision && wrappedRevision.type === "hub:revision");
  assert.equal(wrappedRevision.revision.revision, 4);
  assert.equal(wrappedRevision.revision.rollbackOf, 2);

  const flatRevision = parseWorldEvent({
    type: "hub:revision",
    revision: 5,
    authorPubkey: PUBKEY_A,
    opCount: 0,
  });
  assert.ok(flatRevision && flatRevision.type === "hub:revision");
  assert.equal(flatRevision.revision.revision, 5);
  assert.equal(flatRevision.revision.authorName, "aaaaaaaa…");
});

test("promptOutcome reads nested success and both failure shapes", () => {
  const success = promptOutcome(
    parseCommandResult({
      ok: true,
      commandId: "c1",
      result: { ok: true, revision: 3, ops: [{ op: "placeProp" }] },
    }),
  );
  assert.equal(success.ok, true);
  assert.equal(success.revision, 3);
  assert.equal(success.ops?.length, 1);

  const nestedFailure = promptOutcome(
    parseCommandResult({
      ok: true,
      result: {
        ok: false,
        reason: "unrecognized_prompt",
        message: "Say place…",
      },
    }),
  );
  assert.equal(nestedFailure.ok, false);
  assert.equal(nestedFailure.reason, "unrecognized_prompt");
  assert.equal(nestedFailure.message, "Say place…");

  const topFailure = promptOutcome(
    parseCommandResult({
      ok: false,
      error: "Unrecognized prompt",
      code: "unrecognized_prompt",
    }),
  );
  assert.equal(topFailure.ok, false);
  assert.equal(topFailure.reason, "unrecognized_prompt");
  assert.equal(topFailure.message, "Unrecognized prompt");
  assert.match(describePromptFailure(topFailure), /Unrecognized prompt/);
  assert.match(
    describePromptFailure({ reason: "unrecognized_prompt" }),
    /place <kind> at <x> <z>/,
  );
});

test("rollbackOutcome and portalOutcome read the host results", () => {
  const rolledBack = rollbackOutcome(
    parseCommandResult({
      ok: true,
      result: { ok: true, revision: 6, rollbackOf: 4 },
    }),
  );
  assert.equal(rolledBack.ok, true);
  assert.equal(rolledBack.revision, 6);

  const rollbackRefused = rollbackOutcome(
    parseCommandResult({
      ok: false,
      error: "Unknown revision",
      code: "revision_unknown",
    }),
  );
  assert.equal(rollbackRefused.ok, false);
  assert.equal(rollbackRefused.reason, "revision_unknown");

  const portal = portalOutcome(
    parseCommandResult({
      ok: true,
      result: {
        ok: true,
        portal: {
          id: "portal-arena",
          label: "The Arena",
          target: PORTAL.target,
        },
      },
    }),
  );
  assert.equal(portal.ok, true);
  assert.equal(portal.portal?.target.url, "https://play.example/arena");

  const unknown = portalOutcome(
    parseCommandResult({
      ok: false,
      error: "No such portal",
      code: "portal_unknown",
    }),
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "portal_unknown");

  const missingTarget = portalOutcome(
    parseCommandResult({ ok: true, result: { ok: true } }),
  );
  assert.equal(missingTarget.ok, false);
  assert.equal(missingTarget.reason, "portal_unknown");
});

test("hubWorldInfoFromEntry reads /worlds fields and falls back to the manifest gameplay block", () => {
  const info = hubWorldInfoFromEntry({
    worldId: "commons",
    name: "The Commons",
    kind: "hub",
    spawn: { x: 2, z: -1, yaw: 15 },
    bounds: { minX: -20, maxX: 20, minZ: -18, maxZ: 18 },
    props: [PROP],
    portals: [PORTAL],
    revision: 2,
  });
  assert.deepEqual(info.spawn, { x: 2, z: -1, yaw: 15 });
  assert.deepEqual(info.bounds, { minX: -20, maxX: 20, minZ: -18, maxZ: 18 });
  assert.equal(info.props.length, 1);
  assert.equal(info.portals.length, 1);
  assert.equal(info.revision, 2);

  const fallback = hubWorldInfoFromEntry({
    worldId: "commons",
    name: "The Commons",
    kind: "hub",
    manifest: {
      gameplay: {
        spawn: { x: 3, z: 4 },
        bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
        portals: [
          {
            id: "p1",
            label: "Only label",
            target: { kind: "play", gameName: "game", url: "https://x.test" },
          },
        ],
      },
    },
  });
  assert.deepEqual(fallback.spawn, { x: 3, z: 4, yaw: 0 });
  assert.equal(fallback.portals.length, 0);
  assert.equal(hubWorldInfoFromEntry(null).bounds.minX, -24);
});

test("describeRevision and clampToBounds", () => {
  const [seed, edited] = HISTORY;
  assert.ok(seed && edited);
  assert.equal(describeRevision(seed), "Seed world");
  assert.equal(describeRevision(edited), "“place bench at 4 -3”");
  assert.equal(
    describeRevision({
      revision: 2,
      at: 0,
      authorPubkey: PUBKEY_A,
      authorName: "A",
      rollbackOf: 0,
      opCount: 0,
    }),
    "Restored revision r0",
  );
  assert.deepEqual(
    clampToBounds(30, -30, { minX: -24, maxX: 24, minZ: -24, maxZ: 24 }),
    { x: 24, z: -24 },
  );
});
