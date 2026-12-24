import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Matchmaker } from "../src/matchmaking.js";
import { HostReputation } from "../src/reputation.js";

const PACKAGE = "a".repeat(64);
const PLAYER = "b".repeat(64);
const SEED = "c".repeat(64);

test("host vouches are unique per player+host+game, trusted from seeds, and persisted", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "creaton-vouch-"));
  const file = path.join(dir, "vouches.json");
  try {
    const reputation = new HostReputation({ file, seeds: [SEED] });
    assert.deepEqual(
      reputation.vouch({
        hostId: "h1",
        gameId: PACKAGE,
        player: SEED,
        matchKey: "m1",
        trusted: reputation.isTrusted(SEED, false),
      }),
      { vouches: 1, trustedVouches: 1 },
    );
    assert.deepEqual(
      reputation.vouch({
        hostId: "h1",
        gameId: PACKAGE,
        player: SEED,
        matchKey: "m1",
        trusted: true,
      }),
      { vouches: 1, trustedVouches: 1 },
    );
    assert.deepEqual(
      reputation.vouch({
        hostId: "h1",
        gameId: PACKAGE,
        player: PLAYER,
        matchKey: "m1",
        trusted: reputation.isTrusted(PLAYER, false),
      }),
      { vouches: 2, trustedVouches: 1 },
    );
    const reloaded = new HostReputation({ file, seeds: [SEED] });
    assert.deepEqual(reloaded.stats("h1"), { vouches: 2, trustedVouches: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only a host-reported participant ticket can become a host vouch", async () => {
  const matchmaker = new Matchmaker({
    hostAllowlist: ["host-a"],
    fetchImpl: (async () =>
      Response.json({ roomId: "room-a", roomName: "arena" })) as typeof fetch,
  });
  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: [PACKAGE],
    capacity: 2,
    kind: "first-party",
  });
  const match = await matchmaker.createMatch({
    matchKey: "lobby-a",
    packageId: PACKAGE,
    name: "Ada",
    player: PLAYER,
  });
  assert.equal(match.status, 200);
  const ticket = (match.body as { ticket: string }).ticket;
  assert.equal(matchmaker.vouchTarget(ticket, "host-a"), null);
  assert.equal(
    matchmaker.recordParticipant("lobby-a", ticket, "host-a").status,
    200,
  );
  assert.ok(matchmaker.vouchTarget(ticket, "host-a"));
  assert.equal(matchmaker.vouchTarget(ticket, "other-host"), null);
  assert.equal(matchmaker.hasFirstPartyParticipation(PLAYER), true);
});
