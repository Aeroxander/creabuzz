import assert from "node:assert/strict";
import test from "node:test";
import {
  DEV_MATCH_TICKET_SEED,
  matchPublicKeyFromSeed,
  signMatchTicket,
  verifyMatchTicket,
} from "./match-ticket.ts";

test("a signed ticket verifies only with the matching key and before it expires", () => {
  const publicKey = matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED);
  const ticket = signMatchTicket(
    {
      matchKey: "lobby-1",
      roomId: "room-1",
      name: "Alice",
      player: "a".repeat(64),
    },
    DEV_MATCH_TICKET_SEED,
    1000,
  );
  const claims = verifyMatchTicket(ticket, publicKey, 1001);
  assert.equal(claims?.matchKey, "lobby-1");
  assert.equal(claims?.roomId, "room-1");
  assert.equal(claims?.name, "Alice");
  assert.equal(claims?.player, "a".repeat(64));
  assert.equal(claims?.exp, 1000 + 7200);
  assert.equal(verifyMatchTicket(ticket, publicKey, 1000 + 7200), null);
  const other = matchPublicKeyFromSeed(
    Buffer.alloc(32, 7).toString("base64url"),
  );
  assert.equal(verifyMatchTicket(ticket, other, 1001), null);
  const tampered = `${ticket[0] === "A" ? "B" : "A"}${ticket.slice(1)}`;
  assert.equal(verifyMatchTicket(tampered, publicKey, 1001), null);
  assert.equal(verifyMatchTicket("garbage", publicKey, 1001), null);
});
