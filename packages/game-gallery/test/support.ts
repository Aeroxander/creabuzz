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
import type {
  HostedSessionTransport,
  HostedWorldModeration,
} from "@creaton/game-world-sdk";
import {
  GalleryRuntime,
  worldHostAdapter,
  type GalleryHostConfig,
  type GalleryInterestPayload,
  type GalleryTagView,
  type GalleryWorldDefinition,
  type ResolvedGalleryHostConfig,
  type ResolvedGalleryWorldDefinition,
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

/** Deterministic id source. Tag ids become `tag-<value>`; exports use the next value directly. */
export function makeIds(prefix = "id"): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `${prefix}-${counter.toString(36)}`;
  };
}

export async function tempDir(t: { after(fn: () => unknown): void }, prefix = "creaton-gallery-"): Promise<string> {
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

  interests(): GalleryInterestPayload[] {
    return this.messages
      .filter((message) => message.type === "world:interest")
      .map((message) => message.payload as GalleryInterestPayload);
  }

  events(): Array<{ type: string; data?: any }> {
    return this.messages
      .filter((message) => message.type === "world:event")
      .map((message) => message.payload as { type: string; data?: any });
  }
}

export interface TestHost {
  raw: GalleryHostConfig;
  config: ResolvedGalleryHostConfig;
  world: ResolvedGalleryWorldDefinition;
  manifest: SignedWorldManifest;
  keypair: ServerKeypair;
}

/** Compose a host exactly the way the generic host does: resolve, then build the manifest. */
export function buildHost(
  dataDir: string,
  overrides: Partial<GalleryHostConfig> = {},
  nowSeconds = NOW,
): TestHost {
  const keypair = overrides.keypair ?? generateServerKeypair();
  const raw: GalleryHostConfig = {
    serverId: "gallery-host",
    url: "http://127.0.0.1:4300",
    dataDir,
    ...overrides,
    keypair,
    worlds: overrides.worlds ?? [{ worldId: "gallery", name: "The Tag Wall", kind: "gallery" }],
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
  } = {},
): Promise<GalleryRuntime> {
  const clock = options.clock ?? makeClock();
  return worldHostAdapter.createRuntime({
    config: host.config,
    world: host.world,
    manifest: host.manifest,
    moderation: options.moderation ?? ALLOW_ALL,
    now: clock.now,
  });
}

let authCounter = 0;

/** Fresh single-use kind-27000 join proof for a runtime's server/world/shard. */
export function authFor(
  runtime: GalleryRuntime,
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
      nonce: options.nonce ?? `gallery-auth-${authCounter}`,
      issuedAt,
      expiresAt: options.expiresAt ?? issuedAt + 120,
    },
    (options.key ?? keypair).secretKey,
    { now: nowSeconds },
  );
}

let sessionCounter = 0;

export async function joinAs(
  runtime: GalleryRuntime,
  transport: HostedSessionTransport,
  keypair: ServerKeypair,
  name: string,
  clock: TestClock,
  options: { sessionId?: string; auth?: unknown } = {},
): Promise<{ sessionId: string; result: Awaited<ReturnType<GalleryRuntime["joinSession"]>> }> {
  sessionCounter += 1;
  const sessionId = options.sessionId ?? `session-${sessionCounter}`;
  const auth = options.auth === undefined ? authFor(runtime, keypair, clock.nowSeconds()) : options.auth;
  const result = await runtime.joinSession(sessionId, transport, { pubkey: keypair.pubkey, name, auth });
  return { sessionId, result };
}

let commandCounter = 0;

/** Build a valid command envelope bound to a runtime's world/shard/ruleset and the test clock. */
export function commandFor(
  runtime: GalleryRuntime,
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

/** Latest tag list from a transport's most recent interest message. */
export function latestTags(transport: MockTransport): GalleryTagView[] {
  return transport.latest("world:interest")?.tags ?? [];
}

export function resetTestIdCounters(): void {
  authCounter = 0;
  sessionCounter = 0;
  commandCounter = 0;
}
