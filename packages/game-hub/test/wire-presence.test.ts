import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPlayerSessionProofEvent,
  serverPublicKey,
  type NostrEvent,
  type UnsignedNostrEvent,
} from "@creaton/game-framework";
import type { HostedSessionTransport } from "@creaton/game-world-sdk";
import {
  HUB_EMOTE_EVENT,
  HUB_PRESENCE_EVENT,
  HUB_REACT_EVENT,
  PROP_BOUNDS_INSET,
  type HubInviteView,
} from "../src/index.js";
import { PLAYER_A_KEYS, PLAYER_B_KEYS, PLAYER_C_KEYS, buildHost, makeClock, openRuntime, tempDir } from "./support.js";

interface WireConnection {
  readonly isOpen: boolean;
  connect(): Promise<void>;
  leave(): Promise<void>;
  sendCommand(type: string, payload: unknown): string;
  onInterest(handler: (payload: unknown) => void): () => void;
  onEvent(handler: (event: unknown) => void): () => void;
  onCommandResult(handler: (result: unknown) => void): () => void;
}

type WireConnectionConstructor = new (options: Record<string, unknown>) => WireConnection;

/** Load the real @creaton/game-client WorldConnection from workspace source (same seam as wire-planner). */
async function loadWorldConnection(): Promise<WireConnectionConstructor> {
  const url = new URL("../../game-client/src/connection.ts", import.meta.url).href;
  const mod = (await import(url)) as {
    WorldConnection: WireConnectionConstructor;
  };
  return mod.WorldConnection;
}

function makeSigner(secretKey: Uint8Array) {
  const pubkey = serverPublicKey(secretKey);
  return {
    getPublicKey: () => pubkey,
    signEvent: (template: UnsignedNostrEvent): NostrEvent => {
      const content = JSON.parse(template.content) as {
        purpose: string;
        playerPubkey: string;
        serverId: string;
        worldId?: string;
        shardId?: string;
        nonce: string;
        issuedAt: number;
        expiresAt: number;
      };
      return createPlayerSessionProofEvent(
        {
          purpose: content.purpose as "join",
          playerPubkey: content.playerPubkey,
          serverId: content.serverId,
          ...(content.worldId === undefined ? {} : { worldId: content.worldId }),
          ...(content.shardId === undefined ? {} : { shardId: content.shardId }),
          nonce: content.nonce,
          issuedAt: content.issuedAt,
          expiresAt: content.expiresAt,
        },
        secretKey,
        { now: template.created_at },
      );
    },
  };
}

interface RoomMessage {
  type: string;
  payload: unknown;
}

type Runtime = Awaited<ReturnType<typeof openRuntime>>;

function createBridgeRoom(runtime: Runtime, sessionId: string) {
  const handlers = new Map<string, Array<(payload: any) => void>>();
  const buffered: RoomMessage[] = [];
  const leaveHandlers: Array<(code: number, reason?: string) => void> = [];
  const room = {
    roomId: `room-${sessionId}`,
    sessionId,
    connection: { isOpen: true },
    deliver(type: string, payload: unknown): void {
      const list = handlers.get(type);
      if (!list || list.length === 0) {
        buffered.push({ type, payload });
        return;
      }
      for (const handler of [...list]) handler(payload);
    },
    emitLeave(code: number, reason?: string): void {
      for (const handler of [...leaveHandlers]) handler(code, reason);
    },
    send(type: string, payload: unknown): void {
      if (type !== "world:command") return;
      void runtime.handleCommand(sessionId, payload).then((result) => {
        queueMicrotask(() => room.deliver("world:command-result", result));
      });
    },
    onMessage(type: string, callback: (payload: any) => void): unknown {
      const list = handlers.get(type) ?? [];
      list.push(callback);
      handlers.set(type, list);
      const queued = buffered.filter((message) => message.type === type);
      for (let index = buffered.length - 1; index >= 0; index -= 1) {
        if (buffered[index]!.type === type) buffered.splice(index, 1);
      }
      for (const message of queued) callback(message.payload);
      return () => undefined;
    },
    onLeave(callback: (code: number, reason?: string) => void): unknown {
      leaveHandlers.push(callback);
      return () => undefined;
    },
    async leave(): Promise<number> {
      await runtime.leaveSession(sessionId);
      room.connection.isOpen = false;
      room.emitLeave(4000, "consented");
      return 4000;
    },
  };
  return room;
}

async function connectClient(
  WorldConnection: WireConnectionConstructor,
  runtime: Runtime,
  clock: ReturnType<typeof makeClock>,
  player: typeof PLAYER_A_KEYS,
  name: string,
  sessionId: string,
  options: { invite?: string } = {},
) {
  const interests: any[] = [];
  const events: Array<{ type: string; data?: any }> = [];
  const pendingResults = new Map<string, (result: any) => void>();
  const connection = new WorldConnection({
    hostUrl: "http://host.test",
    serverId: runtime.config.serverId,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    roomType: runtime.world.roomType,
    playerPubkey: player.pubkey,
    playerName: name,
    signer: makeSigner(player.secretKey),
    now: () => clock.nowSeconds(),
    createRoom: async (request: { join: { playerPubkey: string; name: string; auth: NostrEvent } }) => {
      const room = createBridgeRoom(runtime, sessionId);
      const transport: HostedSessionTransport = {
        send: (type, payload) => room.deliver(type, payload),
        close: (code, reason) => {
          room.connection.isOpen = false;
          room.emitLeave(code, reason);
        },
      };
      // The host room must forward `invite` from the join options to joinSession.
      const joined = await runtime.joinSession(sessionId, transport, {
        pubkey: request.join.playerPubkey,
        name: request.join.name,
        auth: request.join.auth,
        ...(options.invite === undefined ? {} : { invite: options.invite }),
      } as never);
      assert.equal(joined.ok, true, `join failed: ${JSON.stringify(joined)}`);
      return room as never;
    },
  });
  connection.onInterest((payload) => interests.push(payload));
  connection.onEvent((event) => events.push(event as { type: string; data?: any }));
  connection.onCommandResult((result) => {
    const record = result as { commandId?: string };
    if (typeof record.commandId === "string") {
      const resolve = pendingResults.get(record.commandId);
      if (resolve) {
        pendingResults.delete(record.commandId);
        resolve(result);
      }
    }
  });
  await connection.connect();
  const command = (type: string, payload: unknown): Promise<any> =>
    new Promise((resolve) => {
      const commandId = connection.sendCommand(type, payload);
      pendingResults.set(commandId, resolve);
    });
  return { connection, interests, events, command };
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

function forward(yawDegrees: number): { x: number; z: number } {
  const rad = (yawDegrees * Math.PI) / 180;
  return { x: -Math.sin(rad), z: -Math.cos(rad) };
}

test("two WorldConnection clients plus a far observer: invite join lands beside the inviter, emote/react reach only nearby players", async (t) => {
  const WorldConnection = await loadWorldConnection();
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "commons", name: "The Commons", kind: "hub" }],
  });
  const runtime = await openRuntime(host, { clock });
  const alice = await connectClient(WorldConnection, runtime, clock, PLAYER_A_KEYS, "Ada", "wire-a");
  let bob: Awaited<ReturnType<typeof connectClient>> | undefined;
  let cara: Awaited<ReturnType<typeof connectClient>> | undefined;
  try {
    await waitFor(() => alice.interests.length > 0, "alice initial interest");
    const moved = await alice.command("move", { x: 5, z: -3, yaw: 0 });
    assert.equal(moved.ok, true);
    const created = await alice.command("createInvite", {});
    assert.equal(created.ok, true);
    const invite = created.invite as HubInviteView;
    assert.equal(invite.inviter, PLAYER_A_KEYS.pubkey);

    // Cara joins and walks out of interest range (far from A's 5,-3).
    cara = await connectClient(WorldConnection, runtime, clock, PLAYER_C_KEYS, "Cara", "wire-c");
    await waitFor(() => cara!.interests.length > 0, "cara initial interest");
    clock.advanceSeconds(0.1);
    const far = await cara.command("move", { x: 20, z: 20 });
    assert.equal(far.ok, true);
    await waitFor(() => alice.interests.at(-1).players.length === 0, "cara out of alice's interest");
    alice.events.length = 0;
    cara.events.length = 0;

    // Bob opens the invite link: the host places him beside Alice, facing her.
    bob = await connectClient(WorldConnection, runtime, clock, PLAYER_B_KEYS, "Ben", "wire-b", {
      invite: invite.token,
    });
    await waitFor(
      () =>
        bob!.interests.length > 0 && alice.interests.at(-1).players.some((p: any) => p.pubkey === PLAYER_B_KEYS.pubkey),
      "bob placed and visible to alice",
    );
    const selfB = bob.interests.at(-1).self as {
      pubkey: string;
      x: number;
      z: number;
      yaw: number;
    };
    const distance = Math.hypot(selfB.x - 5, selfB.z - -3);
    assert.ok(distance > 0 && distance <= 2, `bob should land within 2 m of Alice (got ${distance})`);
    assert.ok(selfB.x >= -24 + PROP_BOUNDS_INSET && selfB.x <= 24 - PROP_BOUNDS_INSET);
    assert.ok(selfB.z >= -24 + PROP_BOUNDS_INSET && selfB.z <= 24 - PROP_BOUNDS_INSET);
    const dirToAlice = { x: 5 - selfB.x, z: -3 - selfB.z };
    const facing = forward(selfB.yaw);
    const dot = (facing.x * dirToAlice.x + facing.z * dirToAlice.z) / Math.hypot(dirToAlice.x, dirToAlice.z);
    assert.ok(dot > 0.999, `bob should face Alice (dot ${dot})`);
    const aliceSelf = alice.interests.at(-1).self as { x: number; z: number };
    assert.equal(aliceSelf.x, 5);
    assert.equal(aliceSelf.z, -3);
    const seenByAlice = alice.interests.at(-1).players.find((p: any) => p.pubkey === PLAYER_B_KEYS.pubkey);
    assert.deepEqual(
      { x: seenByAlice.x, z: seenByAlice.z, yaw: seenByAlice.yaw },
      {
        x: selfB.x,
        z: selfB.z,
        yaw: selfB.yaw,
      },
    );

    // Alice sees the viaInvite announcement; Bob does not see his own join.
    await waitFor(() => alice.events.some((event) => event.type === HUB_PRESENCE_EVENT), "alice invite presence event");
    const invitePresence = alice.events.filter((event) => event.type === HUB_PRESENCE_EVENT);
    assert.equal(invitePresence.length, 1);
    assert.deepEqual(invitePresence[0]!.data, {
      action: "joined",
      pubkey: PLAYER_B_KEYS.pubkey,
      name: "Ben",
      at: clock.now() / 1000,
      welcome: true,
      viaInvite: "Ada",
      inviterPubkey: PLAYER_A_KEYS.pubkey,
    });
    assert.equal(bob.events.filter((event) => event.type === HUB_PRESENCE_EVENT).length, 0);

    // Alice waves: Alice and Bob receive hub:emote; far-away Cara does not.
    const waved = await alice.command("emote", { emote: "wave" });
    assert.equal(waved.ok, true);
    assert.equal(waved.emote, "wave");
    await waitFor(
      () =>
        alice.events.some((event) => event.type === HUB_EMOTE_EVENT) &&
        bob!.events.some((event) => event.type === HUB_EMOTE_EVENT),
      "emote event on alice and bob",
    );
    for (const client of [alice, bob]) {
      const emoteEvents = client.events.filter((event) => event.type === HUB_EMOTE_EVENT);
      assert.equal(emoteEvents.length, 1);
      assert.deepEqual(emoteEvents[0]!.data, {
        pubkey: PLAYER_A_KEYS.pubkey,
        name: "Ada",
        emote: "wave",
        seq: 1,
        at: clock.now() / 1000,
        expiresAt: clock.now() / 1000 + 2,
      });
    }

    // Bob reacts: Alice and Bob receive hub:react; Cara does not.
    const reacted = await bob.command("react", { emoji: "🔥" });
    assert.equal(reacted.ok, true);
    assert.equal(reacted.emoji, "🔥");
    await waitFor(
      () =>
        alice.events.some((event) => event.type === HUB_REACT_EVENT) &&
        bob!.events.some((event) => event.type === HUB_REACT_EVENT),
      "react event on alice and bob",
    );
    for (const client of [alice, bob]) {
      const reactEvents = client.events.filter((event) => event.type === HUB_REACT_EVENT);
      assert.equal(reactEvents.length, 1);
      assert.deepEqual(reactEvents[0]!.data, {
        pubkey: PLAYER_B_KEYS.pubkey,
        name: "Ben",
        emoji: "🔥",
        seq: 2,
        at: clock.now() / 1000,
        expiresAt: clock.now() / 1000 + 2,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(cara.events.length, 0, "far observer should receive no presence/emote/react");

    // Bob leaves: Alice gets the left event; Cara still gets nothing.
    await bob.connection.leave();
    await waitFor(
      () => alice.events.some((event) => event.type === HUB_PRESENCE_EVENT && event.data?.action === "left"),
      "alice left presence event",
    );
    const left = alice.events.filter((event) => event.type === HUB_PRESENCE_EVENT && event.data?.action === "left");
    assert.deepEqual(left[0]!.data, {
      action: "left",
      pubkey: PLAYER_B_KEYS.pubkey,
      name: "Ben",
      at: clock.now() / 1000,
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(cara.events.length, 0);
  } finally {
    await bob?.connection.leave().catch(() => undefined);
    await cara?.connection.leave().catch(() => undefined);
    await alice.connection.leave().catch(() => undefined);
    await runtime.dispose();
  }
});
