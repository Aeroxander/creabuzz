/**
 * B1 edge admission: the trusted host proxy decides whether a WebSocket may be forwarded to a package container.
 *
 * A container never receives unauthenticated traffic. The edge only forwards a connection when the joined room is in
 * its route table (created by a match the host actually opened) and the ticket is a valid platform-signed match ticket
 * for that same room and match. The package id is bound by the route, not by anything the client says.
 *
 * This module is deliberately pure and testable with the same Ed25519 ticket code as the container's own room wrapper;
 * wiring it into the TCP/WebSocket proxy remains the next B1 step.
 */
import {
  type MatchTicketClaims,
  verifyMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import { createServer } from "node:http";

/** A room the host has opened for a match. Only these may be reached through the edge. */
export interface EdgeRoute {
  roomId: string;
  matchKey: string;
  packageId: string;
  /** Epoch seconds; old routes are dropped. */
  createdAt: number;
}

const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ROUTES = 2_000;

export class EdgeRouteTable {
  private readonly routes = new Map<string, EdgeRoute>();

  add(route: EdgeRoute): void {
    if (
      !ROOM_ID.test(route.roomId) ||
      route.matchKey === "" ||
      route.packageId === ""
    ) {
      throw new Error(
        "The edge route needs a room id, match key and package id.",
      );
    }
    if (!this.routes.has(route.roomId) && this.routes.size >= MAX_ROUTES) {
      throw new Error("The edge route table is full.");
    }
    this.routes.set(route.roomId, { ...route });
  }

  remove(roomId: string): void {
    this.routes.delete(roomId);
  }

  get(roomId: string): EdgeRoute | undefined {
    return this.routes.get(roomId);
  }

  size(): number {
    return this.routes.size;
  }

  /** Drop routes older than `maxAgeMs`. */
  sweep(maxAgeMs: number, nowMs = Date.now()): number {
    let removed = 0;
    for (const [roomId, route] of this.routes) {
      if (nowMs - route.createdAt * 1000 >= maxAgeMs) {
        this.routes.delete(roomId);
        removed += 1;
      }
    }
    return removed;
  }
}

export type EdgeAdmission =
  | { ok: true; claims: MatchTicketClaims; route: EdgeRoute }
  | {
      ok: false;
      code: "no_route" | "invalid_ticket" | "wrong_match";
      message: string;
    };

/** Pull the ticket from an Authorization: Bearer header or a `token` query parameter. */
export function ticketFromHeaders(headers: {
  authorization?: string | string[];
  url?: string;
}): string | null {
  const authorization = Array.isArray(headers.authorization)
    ? headers.authorization[0]
    : headers.authorization;
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]) return match[1];
  }
  if (headers.url) {
    try {
      return new URL(headers.url, "http://edge.invalid").searchParams.get(
        "token",
      );
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Decide whether an edge connection for `roomId` may be forwarded. `packageId` is the package route the proxy selected
 * (from its own mapping); a ticket is never trusted to name a package. `nowSeconds` is injectable for tests.
 */
export function admitEdgeConnection(input: {
  ticket: string | null;
  publicKey: string;
  roomId: string;
  packageId: string;
  routes: EdgeRouteTable;
  nowSeconds?: number;
}): EdgeAdmission {
  const route = input.routes.get(input.roomId);
  if (!route || route.packageId !== input.packageId) {
    return {
      ok: false,
      code: "no_route",
      message: "No running package route matches this room.",
    };
  }
  if (!input.ticket) {
    return {
      ok: false,
      code: "invalid_ticket",
      message: "A match ticket is required.",
    };
  }
  const claims = verifyMatchTicket(
    input.ticket,
    input.publicKey,
    input.nowSeconds ?? Math.floor(Date.now() / 1000),
  );
  if (!claims) {
    return {
      ok: false,
      code: "invalid_ticket",
      message: "The match ticket is invalid or expired.",
    };
  }
  if (claims.roomId !== route.roomId || claims.matchKey !== route.matchKey) {
    return {
      ok: false,
      code: "wrong_match",
      message: "The ticket is for another room or match.",
    };
  }
  return { ok: true, claims, route };
}

/** A tiny loopback health probe target for a container's package listener (used by the supervisor wiring step). */
export function containerHealthUrl(port: number): string {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("The container room port must be between 1 and 65535.");
  }
  return `http://127.0.0.1:${port}/health`;
}
