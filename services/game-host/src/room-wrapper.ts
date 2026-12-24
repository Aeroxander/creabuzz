import {
  ErrorCode,
  type Room,
  ServerError,
  type AuthContext,
  type Client,
} from "@colyseus/core";
import type { GameManifest } from "@creaton/core/project/game-package.ts";
import {
  type MatchTicketClaims,
  verifyMatchTicket,
} from "@creaton/core/play/match-ticket.ts";

const MATCH_KEY = /^[A-Za-z0-9_-]{1,64}$/;

export interface WrapRoomOptions {
  publicKey: string;
  packageId: string;
  manifest: GameManifest & { server: NonNullable<GameManifest["server"]> };
  /** Best-effort report of an actually joined player (ticket still verified); game-rooms records participation. */
  onJoinParticipant?: (input: { matchKey: string; roomId: string; ticket: string }) => void;
}

export interface HostRoom {
  matchKey: string;
  hostPackageId: string;
}

/**
 * Wrap a package's room class so the host, not the game, enforces platform tickets.
 *
 * Colyseus 0.18 calls the **static** `Room.onAuth(token, options, context)` during matchmaking, before a seat is
 * reserved, and then exposes its return value as `client.auth`. The wrapper verifies the signed ticket there. The
 * target room is not known statically, so `onJoin` then checks that the ticket is for this exact match and room before
 * calling the package's own `onJoin`. `onDrop`/`allowReconnection` and every other lifecycle hook are inherited.
 *
 * Game packages must export the class as `room` or as the default export, extend the host-provided
 * `@colyseus/core` Room, and implement their lifecycle hooks as prototype methods (the usual Colyseus style).
 */
export function wrapRoomClass(
  Base: typeof Room,
  options: WrapRoomOptions,
): typeof Room {
  const { publicKey, packageId, manifest, onJoinParticipant } = options;

  class AuthoritativeRoom extends Base {
    declare matchKey: string;
    declare hostPackageId: string;
    private holdTimer: ReturnType<typeof setTimeout> | undefined;

    static async onAuth(
      token: string,
      _options?: unknown,
      _context?: AuthContext,
    ): Promise<unknown> {
      const claims = verifyMatchTicket(token ?? "", publicKey);
      if (claims === null) {
        throw new ServerError(
          ErrorCode.AUTH_FAILED,
          "invalid or expired match ticket",
        );
      }
      // Keep the verified raw ticket only on the server-side auth object; onJoin reports it so game-rooms can record
      // participation. It is never put in room state or sent to the game client.
      return { ...claims, ticket: token };
    }

    async onCreate(roomOptions: unknown): Promise<void> {
      const record =
        roomOptions &&
        typeof roomOptions === "object" &&
        !Array.isArray(roomOptions)
          ? (roomOptions as Record<string, unknown>)
          : {};
      const matchKey = record.matchKey;
      if (typeof matchKey !== "string" || !MATCH_KEY.test(matchKey)) {
        throw new ServerError(
          ErrorCode.APPLICATION_ERROR,
          "matchKey is missing or invalid",
        );
      }
      if (record.packageId !== packageId) {
        throw new ServerError(
          ErrorCode.APPLICATION_ERROR,
          "packageId does not match this room",
        );
      }
      this.matchKey = matchKey;
      this.hostPackageId = packageId;

      await super.onCreate?.(roomOptions);

      const ceiling = manifest.server.maxPlayers;
      if (!Number.isFinite(this.maxClients) || this.maxClients > ceiling) {
        this.maxClients = ceiling;
      }

      // Capture the package's onJoin now: a class field (`onJoin = ...`) is created by super(), so inspecting the
      // prototype method misses it. Install one own, non-configurable gate that performs the ticket/capacity checks
      // first and then delegates to whatever the package provided. A package cannot silently replace this later.
      const expectedMatchKey = matchKey;
      const expectedRoomId = this.roomId;
      const packageOnJoin = this.onJoin;
      const enforce = (client: Client): void => {
        const claims = client.auth as MatchTicketClaims | undefined;
        if (
          !claims ||
          claims.matchKey !== expectedMatchKey ||
          claims.roomId !== expectedRoomId
        ) {
          throw new ServerError(
            ErrorCode.AUTH_FAILED,
            "match ticket does not belong to this match",
          );
        }
        const limit = Number.isFinite(this.maxClients)
          ? Math.min(ceiling, this.maxClients)
          : ceiling;
        if (this.clients.length > limit) {
          throw new ServerError(ErrorCode.APPLICATION_ERROR, "room is full");
        }
        // The first real join turns ordinary empty-room disposal back on. Until then the room is held so a player
        // loading a large game bundle after POST /__host/matches cannot arrive to find its room already disposed.
        if (this.holdTimer !== undefined) {
          clearTimeout(this.holdTimer);
          this.holdTimer = undefined;
        }
        this.autoDispose = true;
      };
      Object.defineProperty(this, "onJoin", {
        configurable: false,
        writable: false,
        value: async (
          client: Client,
          joinOptions: unknown,
          auth: unknown,
        ): Promise<void> => {
          enforce(client);
          const joined = client.auth as
            | (MatchTicketClaims & { ticket?: string })
            | undefined;
          if (onJoinParticipant && joined?.player && joined.ticket) {
            try {
              onJoinParticipant({
                matchKey: this.matchKey,
                roomId: this.roomId,
                ticket: joined.ticket,
              });
            } catch {
              // Participation is best-effort; a reporting failure must not block the join itself.
            }
          }
          if (typeof packageOnJoin === "function") {
            await packageOnJoin.call(this, client, joinOptions, auth);
          }
        },
      });
    }
  }

  return AuthoritativeRoom as unknown as typeof Room;
}
