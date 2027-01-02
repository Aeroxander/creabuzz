import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createPlayerSessionProofEvent,
  generateServerKeypair,
  serverKeypairFromHex,
  type CommandEnvelope,
  type JsonValue,
  type PlayerSessionPurpose,
  type ServerKeypair,
  type SignedWorldManifest,
} from "@creaton/game-framework";
import type { HostedSessionTransport, HostedWorldModeration } from "@creaton/game-world-sdk";
import {
  HubRuntime,
  worldHostAdapter,
  type HubHostConfig,
  type HubInterestPayload,
  type HubPlanner,
  type HubProp,
  type HubWorldDefinition,
  type ResolvedHubHostConfig,
  type ResolvedHubWorldDefinition,
} from "../src/index.js";

export const PLAYER_A_KEYS = serverKeypairFromHex("11".repeat(32));
export const PLAYER_B_KEYS = serverKeypairFromHex("22".repeat(32));
export const PLAYER_C_KEYS = serverKeypairFromHex("33".repeat(32));
export const PLAYER_A = PLAYER_A_KEYS.pubkey;
export const PLAYER_B = PLAYER_B_KEYS.pubkey;
export const PLAYER_C = PLAYER_C_KEYS.pubkey;

/** Fixed Unix seconds used by every test clock. */
export const NOW = 1_800_000_000;

export const ALLOW_ALL: HostedWorldModeration = { isBanned: () => false, isMuted: () => false };

/** The Commons seed world from examples/hub.json (eight seed props). */
export const HUB_SEED_PROPS: HubProp[] = [
  { id: "seed-statue", kind: "statue", x: 0, z: -6, yaw: 0, scale: 1.4, color: "#c9c2b6" },
  { id: "seed-bench-w", kind: "bench", x: -5, z: 2, yaw: 90, scale: 1, color: "#8b5e3c" },
  { id: "seed-bench-e", kind: "bench", x: 5, z: 2, yaw: 270, scale: 1, color: "#8b5e3c" },
  { id: "seed-pillar-nw", kind: "pillar", x: -12, z: -10, yaw: 0, scale: 1.2, color: "#d9d2c5" },
  { id: "seed-pillar-ne", kind: "pillar", x: 12, z: -10, yaw: 0, scale: 1.2, color: "#d9d2c5" },
  { id: "seed-tree-sw", kind: "tree", x: -17, z: 12, yaw: 0, scale: 1.5, color: "#4f8a5b" },
  { id: "seed-tree-se", kind: "tree", x: 17, z: 12, yaw: 0, scale: 1.5, color: "#4f8a5b" },
  { id: "seed-arch", kind: "arch", x: 0, z: 12, yaw: 0, scale: 1.5, color: "#c2b280" },
];

export interface TestClock {
  now: () => number;
  nowSeconds: () => number;
  advanceSeconds(seconds: number): void;
  setSeconds(seconds: number): void;
}

/** Mutable injected clock. All runtimes/tests pass the same object so wall time is explicit. */
export function makeClock(startSeconds = NOW): TestClock {
  let ms = startSeconds * 1000;
  return {
    now: () => ms,
    nowSeconds: () => Math.floor(ms / 1000),
    advanceSeconds(seconds) {
      ms += seconds * 1000;
    },
    setSeconds(seconds) {
      ms = seconds * 1000;
    },
  };
}

/** Deterministic id source for exports. */
export function makeIds(prefix = "id"): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `${prefix}-${counter.toString(36)}`;
  };
}

export async function tempDir(t: { after(fn: () => unknown): void }, prefix = "creaton-hub-"): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export class MockTransport implements HostedSessionTransport {
  readonly messages: Array<{ type: "world:interest" | "world:event"; payload: unknown }> = [];
  closed?: { code: number; reason?: string };
  failNextSend = false;
  closeThrows = false;
  onClose?: () => void;

  send(type: "world:interest" | "world:event", payload: unknown): void {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error("send failed");
    }
    this.messages.push({ type, payload });
  }

  close(code: number, reason?: string): void {
    this.closed = { code, reason };
    this.onClose?.();
    if (this.closeThrows) throw new Error("close failed");
  }

  latest(type: "world:interest" | "world:event"): any {
    return [...this.messages].reverse().find((message) => message.type === type)?.payload;
  }

  count(type: "world:interest" | "world:event", predicate: (payload: any) => boolean = () => true): number {
    return this.messages.filter((message) => message.type === type && predicate(message.payload)).length;
  }

  interests(): HubInterestPayload[] {
    return this.messages
      .filter((message) => message.type === "world:interest")
      .map((message) => message.payload as HubInterestPayload);
  }

  events(): Array<{ type: string; data?: any }> {
    return this.messages
      .filter((message) => message.type === "world:event")
      .map((message) => message.payload as { type: string; data?: any });
  }
}

export interface TestHost {
  raw: HubHostConfig;
  config: ResolvedHubHostConfig;
  world: ResolvedHubWorldDefinition;
  manifest: SignedWorldManifest;
  keypair: ServerKeypair;
}

/** Compose a host exactly the way the generic host does: resolve, then build the manifest. */
export function buildHost(
  dataDir: string,
  overrides: Partial<HubHostConfig> = {},
  nowSeconds = NOW,
): TestHost {
  const keypair = overrides.keypair ?? generateServerKeypair();
  const raw: HubHostConfig = {
    serverId: "hub-host",
    url: "http://127.0.0.1:4300",
    dataDir,
    ...overrides,
    keypair,
    worlds: overrides.worlds ?? [{ worldId: "commons", name: "The Commons", kind: "hub" }],
  };
  const config = worldHostAdapter.resolveHostConfig(raw);
  const world = worldHostAdapter.worlds(config)[0]!;
  const manifest = worldHostAdapter.manifestForWorld(config, world, nowSeconds);
  return { raw, config, world, manifest, keypair };
}

export async function openRuntime(
  host: TestHost,
  options: {
    clock?: TestClock;
    moderation?: HostedWorldModeration;
    newId?: () => string;
    planner?: HubPlanner;
  } = {},
): Promise<HubRuntime> {
  const clock = options.clock ?? makeClock();
  if (options.planner !== undefined) {
    return HubRuntime.create({
      config: host.config,
      world: host.world,
      manifest: host.manifest,
      moderation: options.moderation ?? ALLOW_ALL,
      now: clock.now,
      ...(options.newId === undefined ? {} : { newId: options.newId }),
      planner: options.planner,
    });
  }
  return worldHostAdapter.createRuntime({
    config: host.config,
    world: host.world,
    manifest: host.manifest,
    moderation: options.moderation ?? ALLOW_ALL,
    now: clock.now,
    ...(options.newId === undefined ? {} : { newId: options.newId }),
  });
}

let authCounter = 0;

/** Fresh single-use kind-27000 join proof for a runtime's server/world/shard. */
export function authFor(
  runtime: HubRuntime,
  keypair: ServerKeypair,
  nowSeconds: number,
  options: {
    purpose?: PlayerSessionPurpose;
    serverId?: string;
    worldId?: string;
    shardId?: string;
    nonce?: string;
    issuedAt?: number;
    expiresAt?: number;
    key?: ServerKeypair;
  } = {},
) {
  authCounter += 1;
  const issuedAt = options.issuedAt ?? nowSeconds;
  return createPlayerSessionProofEvent(
    {
      purpose: options.purpose ?? "join",
      playerPubkey: keypair.pubkey,
      serverId: options.serverId ?? runtime.config.serverId,
      worldId: options.worldId ?? runtime.world.worldId,
      shardId: options.shardId ?? runtime.world.shardId,
      nonce: options.nonce ?? `hub-auth-${authCounter}`,
      issuedAt,
      expiresAt: options.expiresAt ?? issuedAt + 120,
    },
    (options.key ?? keypair).secretKey,
    { now: nowSeconds },
  );
}

let sessionCounter = 0;

export async function joinAs(
  runtime: HubRuntime,
  transport: HostedSessionTransport,
  keypair: ServerKeypair,
  name: string,
  clock: TestClock,
  options: { sessionId?: string; auth?: unknown } = {},
): Promise<{ sessionId: string; result: Awaited<ReturnType<HubRuntime["joinSession"]>> }> {
  sessionCounter += 1;
  const sessionId = options.sessionId ?? `session-${sessionCounter}`;
  const auth = options.auth === undefined ? authFor(runtime, keypair, clock.nowSeconds()) : options.auth;
  const result = await runtime.joinSession(sessionId, transport, { pubkey: keypair.pubkey, name, auth });
  return { sessionId, result };
}

let commandCounter = 0;

/** Build a valid command envelope bound to a runtime's world/shard/ruleset and the test clock. */
export function commandFor(
  runtime: HubRuntime,
  playerPubkey: string,
  type: string,
  payload: JsonValue,
  nowSeconds: number,
  overrides: Partial<CommandEnvelope> = {},
): CommandEnvelope {
  commandCounter += 1;
  return {
    protocolVersion: "creaton-game-world/0.1",
    commandId: `cmd-${commandCounter}`,
    playerPubkey,
    worldId: runtime.world.worldId,
    shardId: runtime.world.shardId,
    rulesetHash: runtime.rulesetHash,
    type,
    payload,
    issuedAt: nowSeconds,
    ...overrides,
  };
}

export function latestProps(transport: MockTransport) {
  return transport.latest("world:interest")?.props ?? [];
}

export function latestRevision(transport: MockTransport): number | undefined {
  return transport.latest("world:interest")?.revision;
}

export function resetTestIdCounters(): void {
  authCounter = 0;
  sessionCounter = 0;
  commandCounter = 0;
}

export const TWO_PORTALS: HubWorldDefinition["portals"] = [
  {
    id: "portal-arena",
    label: "Arena",
    x: -8,
    z: -14,
    yaw: 0,
    target: { kind: "play", gameName: "Arena", url: "http://localhost:3100/play" },
  },
  {
    id: "portal-orbs",
    label: "Orb Collect",
    x: 8,
    z: -14,
    yaw: 0,
    target: { kind: "play", gameName: "Orb Collect", url: "http://localhost:3100/play" },
  },
];
