import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateServerKeypair,
  validateCommandEnvelope,
  verifyPlayerSessionProofEvent,
  type CommandEnvelope,
  type JsonValue,
} from "@creaton/game-framework";
import {
  WorldConnection,
  type WorldConnectionOptions,
  type WorldRoomFactory,
  type WorldRoomJoinRequest,
  type WorldRoomLike,
} from "../src/index.js";
import { makeSigner, NOW } from "./helpers.js";

class FakeRoom implements WorldRoomLike {
  roomId = "room-1";
  sessionId = "session-1";
  connection = { isOpen: true };
  sent: Array<{ type: string; payload: unknown }> = [];
  leaveCalls: Array<boolean | undefined> = [];
  private readonly messageHandlers = new Map<string, Array<(payload: any) => void>>();
  private readonly leaveHandlers: Array<(code: number, reason?: string) => void> = [];

  send(type: string, payload: unknown): void {
    this.sent.push({ type, payload });
  }

  async leave(consented?: boolean): Promise<number> {
    this.leaveCalls.push(consented);
    this.connection.isOpen = false;
    this.emitLeave(4000, "consented");
    return 4000;
  }

  onMessage(type: string, callback: (payload: any) => void): unknown {
    const list = this.messageHandlers.get(type) ?? [];
    list.push(callback);
    this.messageHandlers.set(type, list);
    return () => undefined;
  }

  onLeave(callback: (code: number, reason?: string) => void): unknown {
    this.leaveHandlers.push(callback);
    return () => undefined;
  }

  emitMessage(type: string, payload: unknown): void {
    for (const handler of this.messageHandlers.get(type) ?? []) handler(payload);
  }

  emitLeave(code: number, reason?: string): void {
    for (const handler of [...this.leaveHandlers]) handler(code, reason);
  }
}

function setup(overrides: Partial<WorldConnectionOptions> = {}) {
  const player = generateServerKeypair();
  const joinRequests: WorldRoomJoinRequest[] = [];
  const rooms: FakeRoom[] = [];
  const createRoom: WorldRoomFactory = async (request) => {
    joinRequests.push(request);
    const room = new FakeRoom();
    rooms.push(room);
    return room;
  };
  const connection = new WorldConnection({
    hostUrl: "http://host.test",
    serverId: "host-a",
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "a".repeat(64),
    roomType: "plaza",
    playerPubkey: player.pubkey,
    playerName: "Traveler",
    signer: makeSigner(player.secretKey),
    now: () => NOW,
    createRoom,
    ...overrides,
  });
  return { player, connection, joinRequests, rooms, createRoom };
}

test("connect builds a fresh join proof and joins the advertised room type", async () => {
  const { player, connection, joinRequests, rooms } = setup();
  assert.equal(connection.isOpen, false);
  await connection.connect();
  assert.equal(connection.isOpen, true);
  assert.equal(connection.roomId, "room-1");
  assert.equal(connection.sessionId, "session-1");
  assert.equal(joinRequests.length, 1);
  const request = joinRequests[0]!;
  assert.equal(request.hostUrl, "http://host.test");
  assert.equal(request.roomType, "plaza");
  assert.equal(request.join.playerPubkey, player.pubkey);
  assert.equal(request.join.name, "Traveler");
  assert.deepEqual(
    verifyPlayerSessionProofEvent(request.join.auth, {
      purpose: "join",
      serverId: "host-a",
      playerPubkey: player.pubkey,
      worldId: "plaza",
      shardId: "main",
      now: NOW,
    }),
    { ok: true },
  );

  // Already open: a second connect is refused rather than leaking a room.
  await assert.rejects(connection.connect(), /already open/);
  assert.equal(joinRequests.length, 1);

  await connection.leave();
  assert.equal(connection.isOpen, false);
  assert.deepEqual(rooms[0]!.leaveCalls, [undefined]);

  // A later connect uses a brand-new single-use proof.
  await connection.connect();
  assert.equal(joinRequests.length, 2);
  assert.notEqual(joinRequests[0]!.join.auth.id, joinRequests[1]!.join.auth.id);
  assert.equal(joinRequests[1]!.join.auth.kind, 27000);
  assert.deepEqual(
    verifyPlayerSessionProofEvent(joinRequests[1]!.join.auth, {
      purpose: "join",
      serverId: "host-a",
      playerPubkey: player.pubkey,
      worldId: "plaza",
      shardId: "main",
      now: NOW,
    }),
    { ok: true },
  );
});

test("connect forwards an invite token only when one is supplied", async () => {
  const withInvite = setup({ invite: "payload.signature" });
  await withInvite.connection.connect();
  assert.equal(withInvite.joinRequests.length, 1);
  assert.equal(withInvite.joinRequests[0]!.join.invite, "payload.signature");
  await withInvite.connection.leave();

  const withoutInvite = setup();
  await withoutInvite.connection.connect();
  assert.equal(withoutInvite.joinRequests.length, 1);
  assert.equal("invite" in withoutInvite.joinRequests[0]!.join, false);
  await withoutInvite.connection.leave();
});

test("interest, event, command-result and leave callbacks fire and can be removed", async () => {
  const { connection, rooms } = setup();
  const received: unknown[] = [];
  const offInterest = connection.onInterest((payload) => received.push(["interest", payload]));
  connection.onEvent((event) => received.push(["event", event]));
  connection.onCommandResult((result) => received.push(["result", result]));
  let leaveCount = 0;
  let leaveArgs: Array<[number, string | undefined]> = [];
  connection.onLeave((code, reason) => {
    leaveCount += 1;
    leaveArgs.push([code, reason]);
  });
  await connection.connect();
  const room = rooms[0]!;
  room.emitMessage("world:interest", { self: { x: 1 } });
  offInterest();
  room.emitMessage("world:interest", { self: { x: 2 } });
  room.emitMessage("world:event", { type: "chat", data: { text: "hi" } });
  room.emitMessage("world:command-result", { ok: false, error: "nope" });
  assert.deepEqual(received, [
    ["interest", { self: { x: 1 } }],
    ["event", { type: "chat", data: { text: "hi" } }],
    ["result", { ok: false, error: "nope" }],
  ]);
  await connection.leave();
  assert.equal(leaveCount, 1);
  assert.deepEqual(leaveArgs, [[4000, "consented"]]);
  // A second leave is a no-op and does not notify again.
  await connection.leave();
  assert.equal(leaveCount, 1);
});

test("an unexpected room drop closes the connection once and allows a fresh reconnect", async () => {
  const { connection, rooms, joinRequests } = setup();
  let leaveCount = 0;
  connection.onLeave(() => {
    leaveCount += 1;
  });
  await connection.connect();
  const firstRoom = rooms[0]!;
  firstRoom.connection.isOpen = false;
  firstRoom.emitLeave(4001, "host restart");
  assert.equal(connection.isOpen, false);
  assert.equal(connection.roomId, null);
  assert.equal(leaveCount, 1);
  // The room is already gone, so an explicit leave does not double-notify.
  await connection.leave();
  assert.equal(leaveCount, 1);

  await connection.connect();
  assert.equal(joinRequests.length, 2);
  assert.equal(joinRequests[0]!.join.auth.id !== joinRequests[1]!.join.auth.id, true);
  assert.equal(connection.isOpen, true);
});

test("sendCommand sends the real command envelope and returns/supplies commandId", async () => {
  const { player, connection, rooms } = setup();
  assert.throws(() => connection.sendCommand("walk", { moveX: 0, moveZ: 0 }), /not open/);
  await connection.connect();
  const room = rooms[0]!;

  const payload = { moveX: 0.5, moveZ: -0.5, sprint: true, jump: true } satisfies JsonValue;
  const returnedId = connection.sendCommand("walk", payload, { commandId: "cmd-1" });
  assert.equal(returnedId, "cmd-1");
  assert.equal(room.sent.length, 1);
  const sent = room.sent[0]!;
  assert.equal(sent.type, "world:command");
  const envelope = sent.payload as CommandEnvelope;
  assert.deepEqual(envelope, {
    protocolVersion: "creaton-game-world/0.1",
    commandId: "cmd-1",
    playerPubkey: player.pubkey,
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "a".repeat(64),
    type: "walk",
    payload,
    issuedAt: NOW,
  });
  assert.deepEqual(
    validateCommandEnvelope(envelope, {
      worldId: "plaza",
      shardId: "main",
      rulesetHash: "a".repeat(64),
      now: NOW,
    }),
    { ok: true },
  );

  // Generated ids are unique and returned to the caller.
  const generatedA = connection.sendCommand("chat", { text: "hello" });
  const generatedB = connection.sendCommand("chat", { text: "hello" });
  assert.equal(typeof generatedA, "string");
  assert.equal(generatedA.length > 0, true);
  assert.notEqual(generatedA, generatedB);
  const generatedEnvelope = room.sent[1]!.payload as CommandEnvelope;
  assert.equal(generatedEnvelope.commandId, generatedA);
  assert.equal(generatedEnvelope.type, "chat");
  assert.deepEqual(generatedEnvelope.payload, { text: "hello" });
  assert.equal("expiresAt" in generatedEnvelope, false);

  // Explicit timestamps are carried through.
  connection.sendCommand("rest", { spotId: "bench" }, { commandId: "cmd-2", issuedAt: NOW - 5, expiresAt: NOW + 60 });
  const timed = room.sent[3]!.payload as CommandEnvelope;
  assert.equal(timed.issuedAt, NOW - 5);
  assert.equal(timed.expiresAt, NOW + 60);

  await connection.leave();
  assert.throws(() => connection.sendCommand("chat", { text: "late" }), /not open/);
});

test("disconnect is a leave alias and an in-flight connect is cancelled by leave", async () => {
  const { player } = setup();
  let releaseJoin: (() => void) | undefined;
  const joinGate = new Promise<void>((resolve) => {
    releaseJoin = resolve;
  });
  const rooms: FakeRoom[] = [];
  const connection = new WorldConnection({
    hostUrl: "http://host.test",
    serverId: "host-a",
    worldId: "plaza",
    shardId: "main",
    rulesetHash: "a".repeat(64),
    roomType: "plaza",
    playerPubkey: player.pubkey,
    signer: makeSigner(player.secretKey),
    now: () => NOW,
    createRoom: async () => {
      const room = new FakeRoom();
      rooms.push(room);
      await joinGate;
      return room;
    },
  });
  const connecting = connection.connect();
  // Let connect reach the room factory before leaving.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await connection.disconnect();
  releaseJoin?.();
  await assert.rejects(connecting, /closed while joining/);
  assert.equal(connection.isOpen, false);
  assert.equal(rooms.length, 1);
  assert.deepEqual(rooms[0]!.leaveCalls, [undefined]);
});
