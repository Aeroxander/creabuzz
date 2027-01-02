import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { ColyseusTestServer } from "@colyseus/testing";
import {
  DEV_MATCH_TICKET_SEED,
  matchPublicKeyFromSeed,
  verifyMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import { verifyMatchReceipt } from "@creaton/core/play/match-receipt.ts";
import {
  matchAttestorAddress,
  matchKeyToBytes32,
  signMatchAttestation,
} from "@creaton/core/play/match-attestation.ts";
import { Matchmaker, type MatchmakerResult } from "../src/matchmaking.js";
import { createGameServer } from "../src/server.js";

const ORIGIN = "http://app.test";
const PACKAGE = "a".repeat(64);
const OTHER_PACKAGE = "b".repeat(64);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

async function readJson(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

let hostCalls: Array<Record<string, unknown>> = [];
let hostStatus = 200;
let hostReply: Record<string, unknown> = {
  roomId: "room-abc123",
  roomName: "arena",
};
let fakeHost: ReturnType<typeof createServer>;
let fakeHostUrl = "";

before(async () => {
  fakeHost = createServer(async (request, response) => {
    if (request.method === "POST" && request.url === "/__host/matches") {
      const body = await readJson(request);
      hostCalls.push(body);
      sendJson(response, hostStatus, hostReply);
      return;
    }
    sendJson(response, 404, { error: "not_found" });
  });
  await new Promise<void>((resolve) =>
    fakeHost.listen(0, "127.0.0.1", () => resolve()),
  );
  fakeHostUrl = `http://127.0.0.1:${(fakeHost.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => fakeHost.close(() => resolve()));
});

async function startServer(
  extra: Parameters<typeof createGameServer>[0] = {},
): Promise<{
  base: string;
  colyseus: ColyseusTestServer;
}> {
  const port = await freePort();
  const server = createGameServer({
    origins: [ORIGIN],
    hostAllowlist: ["first-party", "creator-1"],
    matchTicketSeed: DEV_MATCH_TICKET_SEED,
    ...extra,
  });
  await server.listen(port, "127.0.0.1");
  return {
    base: `http://127.0.0.1:${port}`,
    colyseus: new ColyseusTestServer(server),
  };
}

beforeEach(() => {
  hostCalls = [];
  hostStatus = 200;
  hostReply = { roomId: "room-abc123", roomName: "arena" };
});

test("Matchmaker registers only allowlisted hosts, heartbeats them and expires them", async () => {
  let now = 10_000;
  const matchmaker = new Matchmaker({
    hostAllowlist: ["host-a"],
    now: () => now,
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
  });
  assert.equal(
    matchmaker.register({
      id: "host-b",
      name: "B",
      region: "eu",
      url: "http://127.0.0.1:1",
      packages: [PACKAGE],
    }).status,
    403,
  );
  assert.equal(
    matchmaker.register({
      id: "host-a",
      name: "A",
      region: "eu",
      url: "http://127.0.0.1:1/",
      packages: [PACKAGE],
      capacity: 2,
    }).status,
    200,
  );
  assert.equal(matchmaker.list()[0]?.url, "http://127.0.0.1:1");
  assert.equal(matchmaker.heartbeat({ id: "host-a" }).status, 200);
  assert.equal(matchmaker.heartbeat({ id: "missing" }).status, 404);
  now += 40_000;
  assert.equal(matchmaker.list().length, 0);
});

test("Matchmaker creates one room per lobby, signs a fresh ticket per player and enforces capacity", async () => {
  const now = 100_000;
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const rooms = new Set<string>();
  const matchmaker = new Matchmaker({
    hostAllowlist: ["host-a"],
    now: () => now,
    fetchImpl: (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url, body });
      const key = String(body.matchKey);
      if (!rooms.has(key)) {
        if (rooms.size >= 1) {
          return Response.json({ error: "at_capacity" }, { status: 503 });
        }
        rooms.add(key);
      }
      return Response.json({ roomId: "room-abc123", roomName: "arena" });
    }) as typeof fetch,
  });
  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: [PACKAGE],
    capacity: 1,
  });

  const first = await matchmaker.createMatch({
    matchKey: "lobby-1",
    packageId: PACKAGE,
    name: "Alice",
    player: "c".repeat(64),
  });
  assert.equal(first.status, 200);
  const firstBody = first.body as {
    endpoint: string;
    roomId: string;
    ticket: string;
  };
  assert.equal(firstBody.endpoint, "http://host-a");
  assert.equal(firstBody.roomId, "room-abc123");
  assert.equal(calls.length, 1);
  const alice = verifyMatchTicket(
    firstBody.ticket,
    matchmaker.publicKey(),
    Math.floor(now / 1_000) + 1,
  );
  assert.equal(alice?.matchKey, "lobby-1");
  assert.equal(alice?.name, "Alice");
  assert.equal(alice?.player, "c".repeat(64));

  const second = await matchmaker.createMatch({
    matchKey: "lobby-1",
    packageId: PACKAGE,
    name: "Bob",
  });
  assert.equal(second.status, 200);
  assert.equal(calls.length, 2);
  const bob = verifyMatchTicket(
    (second.body as { ticket: string }).ticket,
    matchmaker.publicKey(),
    Math.floor(now / 1_000) + 1,
  );
  assert.equal(bob?.name, "Bob");
  assert.equal(bob?.roomId, "room-abc123");

  // The host is at its one-room capacity, so another lobby has nowhere to go.
  const third = await matchmaker.createMatch({
    matchKey: "lobby-2",
    packageId: PACKAGE,
    name: "Cara",
  });
  assert.equal(third.status, 503);
  assert.equal((third.body as { error: string }).error, "no_host");

  // A different package is not served by this host at all.
  const other = await matchmaker.createMatch({
    matchKey: "lobby-3",
    packageId: OTHER_PACKAGE,
    name: "Dan",
  });
  assert.equal(other.status, 503);
});

test("concurrent match requests for one lobby get their own tickets", async () => {
  let calls = 0;
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    fetchImpl: (async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return Response.json({ roomId: "room-shared", roomName: "arena" });
    }) as typeof fetch,
  });
  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: [PACKAGE, OTHER_PACKAGE],
    capacity: 2,
  });

  const [aliceResult, bobResult] = await Promise.all([
    matchmaker.createMatch({
      matchKey: "lobby-concurrent",
      packageId: PACKAGE,
      name: "Alice",
      player: "a".repeat(64),
    }),
    matchmaker.createMatch({
      matchKey: "lobby-concurrent",
      packageId: PACKAGE,
      name: "Bob",
      player: "b".repeat(64),
    }),
  ]);
  assert.equal(aliceResult.status, 200);
  assert.equal(bobResult.status, 200);
  assert.equal(calls, 1);
  const alice = verifyMatchTicket(
    (aliceResult.body as { ticket: string }).ticket,
    matchmaker.publicKey(),
  );
  const bob = verifyMatchTicket(
    (bobResult.body as { ticket: string }).ticket,
    matchmaker.publicKey(),
  );
  assert.equal(alice?.name, "Alice");
  assert.equal(alice?.player, "a".repeat(64));
  assert.equal(bob?.name, "Bob");
  assert.equal(bob?.player, "b".repeat(64));
  assert.notEqual(
    (aliceResult.body as { ticket: string }).ticket,
    (bobResult.body as { ticket: string }).ticket,
  );
  assert.equal(bob?.roomId, "room-shared");
});

test("a disposed room is recreated on the next match request, freeing capacity", async () => {
  let calls = 0;
  let disposed = false;
  const rooms = new Map<string, string>();
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      calls += 1;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const key = String(body.matchKey);
      if (disposed) {
        rooms.clear();
        disposed = false;
      }
      if (rooms.size >= 1 && !rooms.has(key)) {
        return Response.json({ error: "at_capacity" }, { status: 503 });
      }
      if (!rooms.has(key)) rooms.set(key, `room-${rooms.size + calls}`);
      return Response.json({ roomId: rooms.get(key), roomName: "arena" });
    }) as typeof fetch,
  });
  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: ["*"],
    capacity: 1,
  });

  const first = await matchmaker.createMatch({
    matchKey: "lobby-old",
    packageId: PACKAGE,
    name: "Alice",
  });
  assert.equal(first.status, 200);
  const firstRoom = (first.body as { roomId: string }).roomId;
  disposed = true; // the host's room was disposed while the lobby stayed open
  const second = await matchmaker.createMatch({
    matchKey: "lobby-old",
    packageId: PACKAGE,
    name: "Bob",
  });
  assert.equal(second.status, 200);
  const secondBody = second.body as { roomId: string; ticket: string };
  assert.notEqual(secondBody.roomId, firstRoom);
  assert.equal(
    verifyMatchTicket(secondBody.ticket, matchmaker.publicKey())?.roomId,
    secondBody.roomId,
  );
  // The host's capacity was released with the old room, so a new lobby can start too.
  disposed = true;
  const third = await matchmaker.createMatch({
    matchKey: "lobby-new",
    packageId: PACKAGE,
    name: "Cara",
  });
  assert.equal(third.status, 200);
  assert.ok(calls >= 3);
});

test("Matchmaker spreads lobbies across hosts that serve the package", async () => {
  const calls: string[] = [];
  let now = 30_000;
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    now: () => now,
    fetchImpl: (async (url: string) => {
      calls.push(url);
      return Response.json({
        roomId: `room-${calls.length}`,
        roomName: "arena",
      });
    }) as typeof fetch,
  });
  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: [PACKAGE],
    capacity: 2,
  });
  matchmaker.register({
    id: "host-b",
    name: "B",
    region: "us",
    url: "http://host-b",
    packages: ["*"],
    capacity: 2,
  });
  const one = await matchmaker.createMatch({
    matchKey: "lobby-a1",
    packageId: PACKAGE,
    name: "A",
  });
  const two = await matchmaker.createMatch({
    matchKey: "lobby-b1",
    packageId: PACKAGE,
    name: "B",
  });
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.deepEqual(calls, [
    "http://host-a/__host/matches",
    "http://host-b/__host/matches",
  ]);
  const hosts = matchmaker.list();
  assert.equal(hosts.find((host) => host.id === "host-a")?.activeMatches, 1);
  assert.equal(hosts.find((host) => host.id === "host-b")?.activeMatches, 1);
  // A package only host-a serves never goes to host-b.
  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: [OTHER_PACKAGE],
    capacity: 2,
  });
  const three = await matchmaker.createMatch({
    matchKey: "lobby-a2",
    packageId: OTHER_PACKAGE,
    name: "C",
  });
  assert.equal(three.status, 200);
  assert.equal((three.body as { endpoint: string }).endpoint, "http://host-a");
});

test("hosting opportunities show unmet demand and how many hosts serve it", async () => {
  let now = 50_000;
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    now: () => now,
    fetchImpl: (async () =>
      Response.json({ roomId: "room-op", roomName: "arena" })) as typeof fetch,
  });
  const unmet = await matchmaker.createMatch({
    matchKey: "lobby-unmet",
    packageId: PACKAGE,
    name: "Alice",
  });
  assert.equal(unmet.status, 503);
  const before = matchmaker.opportunities();
  assert.deepEqual(before, [
    {
      packageId: PACKAGE,
      wanted: 1,
      lastWantedAt: 50_000,
      onlineHosts: 0,
      activeMatches: 0,
    },
  ]);

  matchmaker.register({
    id: "host-a",
    name: "A",
    region: "eu",
    url: "http://host-a",
    packages: [PACKAGE],
    capacity: 2,
  });
  await matchmaker.createMatch({
    matchKey: "lobby-served",
    packageId: PACKAGE,
    name: "Bob",
  });
  const after = matchmaker.opportunities();
  assert.equal(after[0]?.onlineHosts, 1);
  assert.equal(after[0]?.activeMatches, 1);
  assert.equal(after[0]?.wanted, 1);

  now += 60 * 60 * 1_000 + 1; // demand expires after an hour; the live match does not
  assert.deepEqual(matchmaker.opportunities(), []);
});

test("a package can require a first-party host and records its host-share terms", async () => {
  let now = 300_000;
  let community = false;
  let hostShareBps = 4000;
  const hostCalls: string[] = [];
  const fetchImpl = (async (url: string) => {
    const text = String(url);
    if (text.endsWith("/game.json")) {
      return Response.json({
        format: 1,
        name: "Official Game",
        entry: "client/index.html",
        hosting: { community, hostShareBps },
      });
    }
    hostCalls.push(text);
    return Response.json({
      roomId: `room-${hostCalls.length}`,
      roomName: "arena",
    });
  }) as typeof fetch;
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    contentUrl: "http://content",
    now: () => now,
    fetchImpl,
  });
  matchmaker.register({
    id: "host-c",
    name: "Community",
    region: "eu",
    url: "http://host-c",
    packages: [PACKAGE],
    capacity: 2,
  });
  matchmaker.register({
    id: "host-f",
    name: "First party",
    region: "eu",
    url: "http://host-f",
    packages: [PACKAGE],
    capacity: 2,
    kind: "first-party",
  });

  const first = await matchmaker.createMatch({
    matchKey: "lobby-official",
    packageId: PACKAGE,
    name: "Alice",
  });
  assert.equal(first.status, 200);
  const firstBody = first.body as {
    endpoint: string;
    hostKind: string;
    hostShareBps: number;
  };
  assert.equal(firstBody.endpoint, "http://host-f");
  assert.equal(firstBody.hostKind, "first-party");
  assert.equal(firstBody.hostShareBps, 4000);
  assert.deepEqual(hostCalls, ["http://host-f/__host/matches"]);

  // The creator opens the package to community hosts and sets a new host share; the 60s policy cache expires.
  community = true;
  hostShareBps = 2500;
  now += 61_000;
  matchmaker.heartbeat({ id: "host-c" });
  matchmaker.heartbeat({ id: "host-f" });
  const second = await matchmaker.createMatch({
    matchKey: "lobby-community",
    packageId: PACKAGE,
    name: "Bob",
  });
  assert.equal(second.status, 200);
  const secondBody = second.body as {
    endpoint: string;
    hostKind: string;
    hostShareBps: number;
  };
  assert.equal(secondBody.endpoint, "http://host-c");
  assert.equal(secondBody.hostKind, "community");
  assert.equal(secondBody.hostShareBps, 2500);
});

test("an unreadable manifest fails closed for community hosts", async () => {
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    contentUrl: "http://content",
    fetchImpl: (async (url: string) => {
      if (String(url).endsWith("/game.json"))
        return new Response("no", { status: 503 });
      return Response.json({ roomId: "room-x", roomName: "arena" });
    }) as typeof fetch,
  });
  matchmaker.register({
    id: "host-c",
    name: "Community",
    region: "eu",
    url: "http://host-c",
    packages: ["*"],
    capacity: 2,
  });
  const refused = await matchmaker.createMatch({
    matchKey: "lobby-closed",
    packageId: PACKAGE,
    name: "Alice",
  });
  assert.equal(refused.status, 503);
  matchmaker.register({
    id: "host-f",
    name: "First party",
    region: "eu",
    url: "http://host-f",
    packages: ["*"],
    capacity: 2,
    kind: "first-party",
  });
  const allowed = await matchmaker.createMatch({
    matchKey: "lobby-closed",
    packageId: PACKAGE,
    name: "Alice",
  });
  assert.equal(allowed.status, 200);
  assert.equal((allowed.body as { hostKind: string }).hostKind, "first-party");
});

test("Matchmaker keeps the room's host when it goes offline and reports a refused/unreachable host", async () => {
  let now = 200_000;
  let dead = false;
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    now: () => now,
    fetchImpl: (async () => {
      if (dead) throw new Error("connection refused");
      return Response.json({ roomId: "room-dead1", roomName: "arena" });
    }) as typeof fetch,
  });
  matchmaker.register({
    id: "h",
    name: "H",
    region: "eu",
    url: "http://h",
    packages: ["*"],
    capacity: 2,
  });
  const first = await matchmaker.createMatch({
    matchKey: "lobby-x",
    packageId: PACKAGE,
    name: "A",
  });
  assert.equal(first.status, 200);
  dead = true;
  now += 40_000; // the host stopped heartbeating
  const second = await matchmaker.createMatch({
    matchKey: "lobby-y",
    packageId: PACKAGE,
    name: "B",
  });
  assert.equal(second.status, 503);

  matchmaker.register({
    id: "h",
    name: "H",
    region: "eu",
    url: "http://h",
    packages: ["*"],
    capacity: 2,
  });
  const refused = await matchmaker.createMatch({
    matchKey: "lobby-z",
    packageId: PACKAGE,
    name: "C",
  });
  assert.equal(refused.status, 502);
  assert.equal((refused.body as { error: string }).error, "host_unreachable");
});

test("the HTTP match API registers a host, creates a match, and signs a valid ticket", async () => {
  const { base, colyseus } = await startServer();
  try {
    const publicKey = matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED);
    assert.deepEqual(await (await fetch(`${base}/game-keys`)).json(), {
      publicKey,
    });

    const denied = await fetch(`${base}/hosts/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "stranger",
        name: "S",
        region: "eu",
        url: fakeHostUrl,
        packages: [PACKAGE],
      }),
    });
    assert.equal(denied.status, 403);

    const registered = await fetch(`${base}/hosts/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "first-party",
        name: "First party",
        region: "eu",
        url: fakeHostUrl,
        packages: [PACKAGE],
        capacity: 2,
      }),
    });
    assert.equal(registered.status, 200);
    assert.equal(
      (
        (await (
          await fetch(`${base}/hosts/heartbeat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: "first-party" }),
          })
        ).json()) as { ok: boolean }
      ).ok,
      true,
    );

    const makeLobby = async (): Promise<string> => {
      const reply = await fetch(`${base}/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game: "raft" }),
      });
      assert.equal(reply.status, 201);
      return ((await reply.json()) as { id: string }).id;
    };
    const lobby1 = await makeLobby();
    const lobby2 = await makeLobby();
    const lobby3 = await makeLobby();

    const missingLobby = await fetch(`${base}/matches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        matchKey: "no-such-lobby",
        packageId: PACKAGE,
        name: "Alice",
      }),
    });
    assert.equal(missingLobby.status, 404);

    const played = await fetch(`${base}/matches`, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({
        matchKey: lobby1,
        packageId: PACKAGE,
        name: "Alice",
        player: "d".repeat(64),
      }),
    });
    assert.equal(played.status, 200);
    const body = (await played.json()) as {
      endpoint: string;
      roomId: string;
      ticket: string;
      packageId: string;
      hostKind: string;
      hostShareBps: number;
      receipt: string;
    };
    assert.equal(body.endpoint, fakeHostUrl);
    assert.equal(body.roomId, "room-abc123");
    assert.equal(body.packageId, PACKAGE);
    assert.deepEqual(hostCalls, [{ matchKey: lobby1, packageId: PACKAGE }]);
    const claims = verifyMatchTicket(
      body.ticket,
      publicKey,
      Math.floor(Date.now() / 1000),
    );
    assert.equal(claims?.matchKey, lobby1);
    assert.equal(claims?.name, "Alice");

    const receipt = verifyMatchReceipt(body.receipt, publicKey);
    assert.equal(receipt?.matchKey, lobby1);
    assert.equal(receipt?.packageId, PACKAGE);
    assert.equal(receipt?.hostId, "first-party");
    assert.equal(receipt?.roomId, "room-abc123");
    assert.equal(receipt?.hostKind, "community");
    assert.equal(receipt?.hostShareBps, 2500);

    const cors = await fetch(`${base}/hosts`, {
      headers: { Origin: ORIGIN },
    });
    assert.equal(cors.headers.get("access-control-allow-origin"), ORIGIN);
    const noCors = await fetch(`${base}/hosting/opportunities`, {
      headers: { Origin: "https://stranger.example" },
    });
    assert.equal(
      noCors.headers.get("access-control-allow-origin"),
      "https://invalid.invalid",
    );

    const ledger = (await (
      await fetch(`${base}/hosts/first-party/receipts`)
    ).json()) as {
      hostId: string;
      receipts: Array<{ receipt: string; matchKey: string; roomId: string }>;
    };
    assert.equal(ledger.hostId, "first-party");
    assert.equal(ledger.receipts.length, 1);
    assert.equal(
      verifyMatchReceipt(ledger.receipts[0]?.receipt ?? "", publicKey)
        ?.matchKey,
      lobby1,
    );
    assert.equal(
      (await (await fetch(`${base}/hosts/stranger/receipts`)).json()).receipts
        .length,
      0,
    );
    assert.equal((await fetch(`${base}/hosts/bad%20id/receipts`)).status, 400);

    const hosts = (await (await fetch(`${base}/hosts`)).json()) as {
      hosts: Array<{ id: string; online: boolean; activeMatches: number }>;
    };
    assert.equal(
      hosts.hosts.find((host) => host.id === "first-party")?.online,
      true,
    );
    assert.equal(
      hosts.hosts.find((host) => host.id === "first-party")?.activeMatches,
      1,
    );

    const bad = await fetch(`${base}/matches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        matchKey: lobby2,
        packageId: OTHER_PACKAGE,
        name: "Bob",
      }),
    });
    assert.equal(bad.status, 503);

    hostStatus = 500;
    await fetch(`${base}/hosts/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "first-party" }),
    });
    const refused = await fetch(`${base}/matches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        matchKey: lobby3,
        packageId: PACKAGE,
        name: "Cara",
      }),
    });
    assert.equal(refused.status, 502);
  } finally {
    await colyseus.shutdown();
  }
});

test("the host token gates registration and heartbeats when configured", async () => {
  const port = await freePort();
  const server = createGameServer({
    origins: [ORIGIN],
    hostAllowlist: ["first-party"],
    hostToken: "host-secret",
  });
  await server.listen(port, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  try {
    const body = JSON.stringify({
      id: "first-party",
      name: "First",
      region: "eu",
      url: fakeHostUrl,
      packages: [PACKAGE],
    });
    const denied = await fetch(`${base}/hosts/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    assert.equal(denied.status, 401);
    assert.equal(
      (
        await fetch(`${base}/hosts/register`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer host-secret",
          },
          body,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${base}/hosts/heartbeat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: "first-party" }),
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${base}/hosts/heartbeat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer host-secret",
          },
          body: JSON.stringify({ id: "first-party" }),
        })
      ).status,
      200,
    );
  } finally {
    await server.gracefullyShutdown(false);
  }
});

test("a registered host payout yields a signed match attestation for split-at-purchase", async () => {
  const KEY =
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const HOST = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const STORE = "0x1111111111111111111111111111111111111111";
  const { base, colyseus } = await startServer({
    matchAttestorKey: KEY,
    chainId: 31337,
    itemStore: STORE,
  });
  assert.equal(
    matchAttestorAddress(KEY),
    "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  );

  const registered = await fetch(`${base}/hosts/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: "first-party",
      name: "First-party",
      region: "eu",
      url: fakeHostUrl,
      packages: [PACKAGE],
      capacity: 4,
      kind: "first-party",
      payout: HOST,
    }),
  });
  assert.equal(registered.status, 200);
  const lobbyReply = await fetch(`${base}/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ game: "raft" }),
  });
  assert.equal(lobbyReply.status, 201);
  const matchKey = ((await lobbyReply.json()) as { id: string }).id;
  const matched = await fetch(`${base}/matches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ matchKey, packageId: PACKAGE, name: "Ada" }),
  });
  assert.equal(matched.status, 200, await matched.clone().text());
  const body = (await matched.json()) as {
    hostPayout?: string;
    hostShareBps: number;
    attestation?: string;
  };
  assert.equal(body.hostPayout, HOST);
  assert.equal(body.hostShareBps, 2500);
  const expected = signMatchAttestation(
    {
      chainId: 31337,
      itemStore: STORE,
      matchKey: matchKeyToBytes32(matchKey),
      packageId: PACKAGE,
      host: HOST,
      hostShareBps: 2500,
    },
    KEY,
  );
  assert.equal(body.attestation, expected);

  // A malformed payout is refused at registration; a host without payout still gets ordinary matches (no attestation).
  const bad = await fetch(`${base}/hosts/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: "creator-1",
      name: "Creator",
      region: "eu",
      url: fakeHostUrl,
      packages: [PACKAGE],
      payout: "not-an-address",
    }),
  });
  assert.equal(bad.status, 400);
  await colyseus.shutdown();
});

test("open registration can require hosts to report docker isolation", () => {
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    requireDockerIsolation: true,
  });
  const base = {
    name: "Host",
    region: "eu",
    url: "http://127.0.0.1:1",
    packages: [PACKAGE],
  };
  const off = matchmaker.register({ ...base, id: "community-off" });
  assert.equal(off.status, 403);
  assert.deepEqual(off.body, { error: "isolation_required" });
  const docker = matchmaker.register({
    ...base,
    id: "community-docker",
    isolation: "docker",
  });
  assert.equal(docker.status, 200);
  assert.equal(matchmaker.list()[0]?.isolation, "docker");
  assert.equal(
    new Matchmaker({
      hostAllowlist: ["*"],
      requireDockerIsolation: true,
    }).register({
      ...base,
      id: "community-default",
    }).status,
    403,
  );
});

test("open community host registration works without an allowlist, but first-party stays trusted", () => {
  const matchmaker = new Matchmaker({
    hostAllowlist: [],
    openHosts: true,
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
  });
  const base = {
    name: "Community host",
    region: "eu",
    url: "http://127.0.0.1:1",
    packages: [PACKAGE],
  };
  const community = matchmaker.register({ ...base, id: "unofficial-1" });
  assert.equal(community.status, 200);
  assert.equal(matchmaker.list()[0]?.kind, "community");
  const fakeOfficial = matchmaker.register({
    ...base,
    id: "fake-first-party",
    kind: "first-party",
  });
  assert.equal(fakeOfficial.status, 403);
  assert.deepEqual(fakeOfficial.body, { error: "first_party_not_verified" });
  const trusted = new Matchmaker({
    hostAllowlist: ["official-1"],
    openHosts: true,
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
  });
  assert.equal(
    trusted.register({ ...base, id: "official-1", kind: "first-party" }).status,
    200,
  );
  assert.equal(
    trusted.register({ ...base, id: "official-2", kind: "first-party" }).status,
    403,
  );
});

test("open hosts let community hosts register without the host token but keep official ids gated", async () => {
  const port = await freePort();
  const server = createGameServer({
    origins: [ORIGIN],
    hostAllowlist: ["first-party"],
    hostToken: "host-secret",
    openHosts: true,
  });
  await server.listen(port, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  try {
    const post = (path: string, body: unknown, token?: string) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
    const community = {
      id: "community-1",
      name: "Community",
      region: "eu",
      url: fakeHostUrl,
      packages: [PACKAGE],
      kind: "community",
    };
    assert.equal((await post("/hosts/register", community)).status, 200);
    assert.equal(
      (await post("/hosts/heartbeat", { id: community.id })).status,
      200,
    );
    // An official id cannot be claimed without the shared token, even in a community-shaped body.
    assert.equal(
      (
        await post("/hosts/register", {
          ...community,
          id: "first-party",
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await post("/hosts/register", {
          ...community,
          id: "community-official",
          kind: "first-party",
        })
      ).status,
      401,
    );
    assert.equal(
      (await post("/hosts/heartbeat", { id: "first-party" })).status,
      401,
    );
    assert.equal(
      (
        await post(
          "/hosts/register",
          { ...community, id: "first-party" },
          "host-secret",
        )
      ).status,
      200,
    );
  } finally {
    await server.gracefullyShutdown(false);
  }
});

test("a preferred host is chosen when eligible, and an unavailable preference is refused", async () => {
  const calls: string[] = [];
  const matchmaker = new Matchmaker({
    hostAllowlist: ["*"],
    fetchImpl: (async (url: string) => {
      calls.push(url);
      return Response.json({ roomId: "room-pref", roomName: "arena" });
    }) as typeof fetch,
  });
  for (const [id, url] of [
    ["host-a", "http://host-a"],
    ["host-b", "http://host-b"],
  ] as const) {
    matchmaker.register({
      id,
      name: id,
      region: "eu",
      url,
      packages: [PACKAGE],
      capacity: 2,
    });
  }
  const preferred = await matchmaker.createMatch({
    matchKey: "lobby-preferred",
    packageId: PACKAGE,
    name: "Ada",
    preferredHostId: "host-b",
  });
  assert.equal(preferred.status, 200);
  assert.equal(
    (preferred.body as { endpoint: string }).endpoint,
    "http://host-b",
  );
  assert.deepEqual(calls, ["http://host-b/__host/matches"]);
  const unavailable = await matchmaker.createMatch({
    matchKey: "lobby-missing-host",
    packageId: PACKAGE,
    name: "Ada",
    preferredHostId: "host-gone",
  });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(unavailable.body, { error: "preferred_host_unavailable" });
});
