import assert from "node:assert/strict";
import test from "node:test";
import {
  DEV_MATCH_TICKET_SEED,
  matchPublicKeyFromSeed,
  signMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import {
  admitEdgeConnection,
  EdgeRouteTable,
  ticketFromHeaders,
} from "../src/edge-admission.ts";

const PUBLIC_KEY = matchPublicKeyFromSeed(DEV_MATCH_TICKET_SEED);
const PACKAGE = "a".repeat(64);
const ROOM = "room-edge-1";
const MATCH = "lobby-edge-1";

function ticket(now = 1_000): string {
  return signMatchTicket(
    { matchKey: MATCH, roomId: ROOM, name: "Ada" },
    DEV_MATCH_TICKET_SEED,
    now,
  );
}
function codeOf(result: ReturnType<typeof admitEdgeConnection>): string {
  assert.equal(result.ok, false);
  return result.ok ? "" : result.code;
}

function table(): EdgeRouteTable {
  const routes = new EdgeRouteTable();
  routes.add({
    roomId: ROOM,
    matchKey: MATCH,
    packageId: PACKAGE,
    createdAt: 1_000,
  });
  return routes;
}

test("the edge admits only a valid ticket for a route the host opened", () => {
  const routes = table();
  const accepted = admitEdgeConnection({
    ticket: ticket(),
    publicKey: PUBLIC_KEY,
    roomId: ROOM,
    packageId: PACKAGE,
    routes,
    nowSeconds: 1_000,
  });
  assert.equal(accepted.ok, true);
  if (accepted.ok) {
    assert.equal(accepted.claims.matchKey, MATCH);
    assert.equal(accepted.claims.roomId, ROOM);
    assert.equal(accepted.route.packageId, PACKAGE);
  }

  assert.equal(
    admitEdgeConnection({
      ticket: null,
      publicKey: PUBLIC_KEY,
      roomId: ROOM,
      packageId: PACKAGE,
      routes,
      nowSeconds: 1_000,
    }).ok,
    false,
  );
  assert.deepEqual(
    admitEdgeConnection({
      ticket: ticket(),
      publicKey: PUBLIC_KEY,
      roomId: ROOM,
      packageId: "b".repeat(64),
      routes,
      nowSeconds: 1_000,
    }),
    {
      ok: false,
      code: "no_route",
      message: "No running package route matches this room.",
    },
  );
  assert.equal(
    codeOf(
      admitEdgeConnection({
        ticket: ticket(1_000),
        publicKey: PUBLIC_KEY,
        roomId: ROOM,
        packageId: PACKAGE,
        routes,
        nowSeconds: 10_000,
      }),
    ),
    "invalid_ticket",
  );
  assert.equal(
    codeOf(
      admitEdgeConnection({
        ticket: ticket(),
        publicKey: PUBLIC_KEY,
        roomId: "room-other",
        packageId: PACKAGE,
        routes,
        nowSeconds: 1_000,
      }),
    ),
    "no_route",
  );
  // A valid ticket for another match/room cannot be replayed into this route.
  const otherTicket = signMatchTicket(
    { matchKey: "lobby-other", roomId: ROOM, name: "Ada" },
    DEV_MATCH_TICKET_SEED,
    1_000,
  );
  assert.equal(
    codeOf(
      admitEdgeConnection({
        ticket: otherTicket,
        publicKey: PUBLIC_KEY,
        roomId: ROOM,
        packageId: PACKAGE,
        routes,
        nowSeconds: 1_000,
      }),
    ),
    "wrong_match",
  );
});

test("tickets are read from Bearer headers or the token query and routes can be swept", () => {
  assert.equal(
    ticketFromHeaders({ authorization: "Bearer abc.def" }),
    "abc.def",
  );
  assert.equal(ticketFromHeaders({ authorization: ["Bearer x.y"] }), "x.y");
  assert.equal(
    ticketFromHeaders({ url: "/room-edge-1?token=abc.def" }),
    "abc.def",
  );
  assert.equal(
    ticketFromHeaders({
      authorization: "Basic abc",
      url: "https://x.invalid/room",
    }),
    null,
  );

  const routes = table();
  assert.equal(routes.sweep(1_000, 1_500_000 * 1000), 1);
  assert.equal(routes.size(), 0);
});
