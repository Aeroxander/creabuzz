import assert from "node:assert/strict";
import test from "node:test";
import { Room } from "@colyseus/core";
import {
  DEV_MATCH_TICKET_SEED,
  matchPublicKeyFromSeed,
} from "@creaton/core/play/match-ticket.ts";
import { wrapRoomClass } from "../src/room-wrapper.js";

const PACKAGE = "a".repeat(64);
const manifest = {
  format: 1 as const,
  name: "Fixture",
  entry: "client/index.html",
  server: {
    entry: "server/index.js",
    room: "fixture",
    tickRate: 30,
    maxPlayers: 2,
  },
};

test("a package class-field onJoin cannot bypass the ticket binding", async () => {
  let joined = 0;
  class FieldRoom extends Room {
    // The pattern a game package uses for a bound handler; it creates an own property and would shadow a wrapper
    // prototype method if the wrapper relied on one.
    onJoin = async (): Promise<void> => {
      joined += 1;
    };
  }
  const Wrapped = wrapRoomClass(FieldRoom as unknown as typeof Room, {
    publicKey: matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED),
    packageId: PACKAGE,
    manifest,
  });
  const room = new Wrapped() as unknown as Room & { roomId: string };
  room.roomId = "room-1";
  await room.onCreate?.({ matchKey: "lobby-1", packageId: PACKAGE });
  const onJoin = room.onJoin as unknown as (
    client: unknown,
    options: unknown,
    auth: unknown,
  ) => Promise<void>;
  assert.equal(typeof onJoin, "function");

  await assert.rejects(
    onJoin(
      { auth: { matchKey: "lobby-other", roomId: "room-1" } },
      {},
      undefined,
    ),
    /does not belong/,
  );
  await assert.rejects(
    onJoin(
      { auth: { matchKey: "lobby-1", roomId: "room-other" } },
      {},
      undefined,
    ),
    /does not belong/,
  );
  await onJoin(
    { auth: { matchKey: "lobby-1", roomId: "room-1" } },
    {},
    undefined,
  );
  assert.equal(joined, 1);
});
