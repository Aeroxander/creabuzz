import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  HostedWorldDescriptor,
  HostedWorldRuntime,
} from "@creaton/game-world-sdk";
import { createWorldRoomClass } from "../src/room.js";

interface RecordedJoin {
  sessionId: string;
  options: Record<string, unknown>;
}

function makeRuntime(): { runtime: HostedWorldRuntime; joins: RecordedJoin[] } {
  const joins: RecordedJoin[] = [];
  const runtime = {
    world: {
      worldId: "commons",
      shardId: "main",
      name: "The Commons",
      kind: "hub",
      roomType: "world:commons",
      playerCapacity: 8,
    },
    playerCount: 0,
    joinSession: async (
      sessionId: string,
      _transport: unknown,
      options: Record<string, unknown>,
    ) => {
      joins.push({ sessionId, options });
      return { ok: true };
    },
  } as unknown as HostedWorldRuntime<HostedWorldDescriptor>;
  return { runtime, joins };
}

async function invokeOnJoin(
  runtime: HostedWorldRuntime,
  options: Record<string, unknown> | undefined,
): Promise<void> {
  const RoomClass = createWorldRoomClass(runtime);
  const room = Object.create(RoomClass.prototype) as {
    state: { playerCount: number };
    onJoin: (
      client: unknown,
      options: Record<string, unknown> | undefined,
    ) => Promise<void>;
  };
  // Room.prototype.state is an accessor backed by private fields; shadow it with plain data for this unit test.
  Object.defineProperty(room, "state", {
    value: { playerCount: 0 },
    writable: true,
    configurable: true,
  });
  const client = {
    sessionId: "session-1",
    send: () => undefined,
    leave: () => undefined,
  };
  await room.onJoin(client, options);
}

test("the world room forwards a join invite to the runtime only when present", async () => {
  const { runtime, joins } = makeRuntime();
  await invokeOnJoin(runtime, {
    playerPubkey: "a".repeat(64),
    name: "Alice",
    auth: { id: "proof" },
    invite: "token.signature",
  });
  await invokeOnJoin(runtime, {
    playerPubkey: "b".repeat(64),
    name: "Bob",
    auth: { id: "proof" },
  });
  await invokeOnJoin(runtime, {
    playerPubkey: "c".repeat(64),
    name: "Carol",
    auth: { id: "proof" },
    invite: "",
  });

  assert.equal(joins.length, 3);
  const [first, second, third] = joins;
  assert.ok(first && second && third);
  assert.equal(first.options.invite, "token.signature");
  assert.equal("invite" in second.options, false);
  // An empty string is still forwarded so the runtime can reject it as invite_invalid.
  assert.equal(third.options.invite, "");
});
