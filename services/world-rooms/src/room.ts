import { type Client, Room } from "@colyseus/core";
import { schema, t, type SchemaType } from "@colyseus/schema";
import type {
  HostedWorldDescriptor,
  HostedWorldRuntime,
} from "@creaton/game-world-sdk";

/** Minimal synced room metadata. Entities are never put in schema; interest messages carry them. */
export const WorldRoomState = schema(
  {
    worldId: t.string().default(""),
    shardId: t.string().default(""),
    rulesetHash: t.string().default(""),
    tick: t.number().default(0),
    worldTimeSeconds: t.number().default(0),
    playerCount: t.number().default(0),
  },
  "WorldRoomState",
);
export type WorldRoomState = SchemaType<typeof WorldRoomState>;

const MAX_COMMAND_BYTES = 16 * 1024;

/** A Colyseus room bound to one WorldRuntime (one shard). */
export type WorldRoomClass = new () => Room<{ state: WorldRoomState }>;

/**
 * Create a room class for a runtime. The room is only a transport adapter:
 * joins/leaves/commands/ticks all delegate to the runtime, and only in-range
 * entities are sent through `world:interest`. Clients must include a signed
 * player session proof (`auth` in join options) for the claimed player key.
 */
export function createWorldRoomClass<
  W extends HostedWorldDescriptor,
  R extends HostedWorldRuntime<W>,
>(runtime: R): WorldRoomClass {
  return class ConfiguredWorldRoom extends Room<{ state: WorldRoomState }> {
    override state = new WorldRoomState();

    override onCreate(): void {
      this.autoDispose = false;
      this.maxClients = runtime.world.playerCapacity;
      runtime.roomId = this.roomId;

      this.state.worldId = runtime.world.worldId;
      this.state.shardId = runtime.world.shardId;
      this.state.rulesetHash = runtime.rulesetHash;
      this.state.tick = runtime.clock.tick;
      this.state.worldTimeSeconds = runtime.clock.elapsedSeconds;
      this.state.playerCount = runtime.playerCount;

      this.onMessage(
        "world:command",
        async (client: Client, payload: unknown) => {
          let bytes: number;
          try {
            bytes = Buffer.byteLength(JSON.stringify(payload) ?? "", "utf8");
          } catch {
            client.send("world:command-result", {
              ok: false,
              error: "Command is not JSON.",
              code: "bad_command",
            });
            return;
          }
          if (bytes > MAX_COMMAND_BYTES) {
            client.send("world:command-result", {
              ok: false,
              error: "Command is too large.",
              code: "command_too_large",
            });
            return;
          }
          const result = await runtime.handleCommand(client.sessionId, payload);
          try {
            client.send("world:command-result", result);
          } catch {
            // The client left while its command was running; state is already persisted by the runtime.
          }
        },
      );

      // Fixed simulation step: the world clock advances by exactly one tick per
      // callback, never by the event loop's measured delta. Wall jitter and
      // pauses therefore change when ticks happen, not what a tick computes —
      // replaying the same commands from the same snapshot stays deterministic.
      const stepMs = 1000 / runtime.settings.tickRateHz;
      const interval = Math.max(10, Math.round(stepMs));
      this.setSimulationInterval(() => {
        runtime.tick(stepMs);
        this.state.tick = runtime.clock.tick;
        this.state.worldTimeSeconds = runtime.clock.elapsedSeconds;
        this.state.playerCount = runtime.playerCount;
      }, interval);
    }

    override async onJoin(
      client: Client,
      options:
        | {
            playerPubkey?: unknown;
            name?: unknown;
            auth?: unknown;
            invite?: unknown;
          }
        | undefined,
    ): Promise<void> {
      const optionsRecord =
        options !== null && typeof options === "object" ? options : {};
      const pubkey =
        typeof optionsRecord.playerPubkey === "string"
          ? optionsRecord.playerPubkey
          : "";
      const name =
        typeof optionsRecord.name === "string" ? optionsRecord.name : "";
      const auth = optionsRecord.auth;
      const joinOptions: {
        pubkey: string;
        name: string;
        auth: unknown;
        invite?: unknown;
      } = { pubkey, name, auth };
      if (optionsRecord.invite !== undefined)
        joinOptions.invite = optionsRecord.invite;
      const result = await runtime.joinSession(
        client.sessionId,
        {
          send: (type, payload) => {
            client.send(type, payload);
          },
          close: (code, reason) => {
            // Custom code/reason lets the client observe why it was disconnected;
            // Colyseus still runs the room's normal onLeave cleanup afterwards.
            client.leave(code, reason);
          },
        },
        joinOptions,
      );
      if (!result.ok) throw new Error(result.reason);
      this.state.playerCount = runtime.playerCount;
    }

    override async onLeave(client: Client): Promise<void> {
      await runtime.leaveSession(client.sessionId);
      this.state.playerCount = runtime.playerCount;
    }

    override async onDispose(): Promise<void> {
      runtime.roomId = undefined;
      await runtime.flush().catch(() => undefined);
    }
  };
}
