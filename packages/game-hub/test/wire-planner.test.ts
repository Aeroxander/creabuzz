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
  HUB_PLAN_EVENT,
  HUB_REVISION_EVENT,
  type HubPlan,
  type HubRevisionEventData,
} from "../src/index.js";
import {
  HUB_SEED_PROPS,
  PLAYER_A_KEYS,
  PLAYER_B_KEYS,
  TWO_PORTALS,
  buildHost,
  makeClock,
  openRuntime,
  tempDir,
} from "./support.js";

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

/**
 * Load the real @creaton/game-client WorldConnection from its workspace source.
 * The specifier is built at runtime so game-hub's tsconfig does not need the
 * browser package's DOM lib just to typecheck this test.
 */
async function loadWorldConnection(): Promise<WireConnectionConstructor> {
  const url = new URL("../../game-client/src/connection.ts", import.meta.url).href;
  const mod = (await import(url)) as { WorldConnection: WireConnectionConstructor };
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
      const joined = await runtime.joinSession(sessionId, transport, {
        pubkey: request.join.playerPubkey,
        name: request.join.name,
        auth: request.join.auth,
      });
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

test("two WorldConnection clients: Alice previews, Bob sees no change, Alice applies once, Bob cannot apply her plan", async (t) => {
  const WorldConnection = await loadWorldConnection();
  const dir = await tempDir(t);
  const clock = makeClock();
  const host = buildHost(dir, {
    worlds: [{ worldId: "commons", name: "The Commons", kind: "hub", portals: TWO_PORTALS, props: HUB_SEED_PROPS }],
    planner: { minPlanIntervalMs: 0 },
  });
  const runtime = await openRuntime(host, { clock });
  const alice = await connectClient(WorldConnection, runtime, clock, PLAYER_A_KEYS, "Ada", "wire-a");
  const bob = await connectClient(WorldConnection, runtime, clock, PLAYER_B_KEYS, "Ben", "wire-b");
  try {
    await waitFor(
      () => alice.interests.length > 0 && bob.interests.length > 0,
      "initial interest on both clients",
    );
    assert.equal(alice.interests.at(-1).revision, 0);
    assert.equal(bob.interests.at(-1).revision, 0);

    // Alice plans: preview only, nothing changes on the host or for Bob.
    const planned = await alice.command("planPrompt", { text: "make the benches blue" });
    assert.equal(planned.ok, true);
    assert.equal(planned.status, "ready");
    const plan = planned.plan as HubPlan;
    assert.match(plan.planId, /^plan-[0-9a-f]{16}$/);
    assert.equal(plan.ops.length, 2);
    assert.equal(plan.diff.changed.length, 2);
    assert.equal(runtime.state.revision, 0);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(alice.interests.at(-1).revision, 0);
    assert.equal(bob.interests.at(-1).revision, 0);
    assert.deepEqual(bob.interests.at(-1).props, HUB_SEED_PROPS);
    assert.equal(bob.events.filter((event) => event.type === HUB_PLAN_EVENT).length, 0);
    assert.equal(alice.events.filter((event) => event.type === HUB_PLAN_EVENT).length, 0);

    // Alice applies: one revision, both clients see the new props and the revision event.
    const applied = await alice.command("applyPlan", { planId: plan.planId });
    assert.equal(applied.ok, true);
    assert.equal(applied.revision, 1);
    assert.equal(applied.planId, plan.planId);
    assert.equal(runtime.state.revision, 1);
    await waitFor(
      () => alice.interests.at(-1).revision === 1 && bob.interests.at(-1).revision === 1,
      "revision 1 interest on both clients",
    );
    for (const client of [alice, bob]) {
      assert.deepEqual(
        client.interests.at(-1).props.filter((prop: any) => prop.kind === "bench").map((prop: any) => prop.color),
        ["#3b82f6", "#3b82f6"],
      );
      const revisionEvents = client.events.filter((event) => event.type === HUB_REVISION_EVENT);
      assert.equal(revisionEvents.length, 1);
      const data = revisionEvents[0]!.data as HubRevisionEventData;
      assert.equal(data.revision, 1);
      assert.equal(data.prompt, "make the benches blue");
      assert.equal(data.plan?.planId, plan.planId);
      assert.equal(data.plan?.provider, "deterministic");
    }

    // Bob cannot apply Alice's next plan.
    const second = await alice.command("planPrompt", { text: "make the benches gold" });
    assert.equal(second.ok, true);
    assert.equal(second.status, "ready");
    const secondPlan = second.plan as HubPlan;
    const bobApply = await bob.command("applyPlan", { planId: secondPlan.planId });
    assert.equal(bobApply.ok, false);
    assert.equal(bobApply.code, "plan_not_owner");
    assert.equal(bobApply.reason, "plan_not_owner");
    assert.equal(runtime.state.revision, 1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(bob.interests.at(-1).revision, 1);
    assert.equal(alice.interests.at(-1).revision, 1);

    // Alice's own cancel is acknowledged.
    const cancelled = await alice.command("cancelPlan", { planId: secondPlan.planId });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.cancelled, true);
  } finally {
    await alice.connection.leave().catch(() => undefined);
    await bob.connection.leave().catch(() => undefined);
    await runtime.dispose();
  }
});
