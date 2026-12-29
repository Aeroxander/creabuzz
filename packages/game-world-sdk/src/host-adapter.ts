import type {
  ExportEnvelope,
  ImportMode,
  PortalTicket,
  ServerKeypair,
  SignedWorldManifest,
  VerificationResult,
} from "@creaton/game-framework";
import type { CommandResult } from "./commands.js";
import type { HostHealth } from "./host.js";
import type { SoftImportResult } from "./transfers.js";

/**
 * The common world identity the generic host transport needs. A genre's own
 * world definition extends this shape structurally; the host never reads farm
 * or gallery fields directly.
 */
export interface HostedWorldDescriptor {
  readonly worldId: string;
  readonly shardId: string;
  readonly name: string;
  readonly kind: string;
  readonly roomType: string;
  readonly playerCapacity: number;
}

/** One connected client's transport, supplied by the host room to the runtime. */
export interface HostedSessionTransport {
  send(type: "world:interest" | "world:event", payload: unknown): void;
  close?(code: number, reason?: string): void;
}

/** Join options accepted by a hosted runtime. `auth` is the signed kind-27000 proof. */
export interface HostedJoinSessionOptions {
  pubkey: string;
  name?: string;
  auth?: unknown;
}

export type HostedJoinResult = { ok: true } | { ok: false; reason: string };

/** The minimal soft-import input the transport forwards to a runtime. */
export interface HostedSoftImportOptions {
  envelope: ExportEnvelope;
  mode: ImportMode;
  sourceManifest: SignedWorldManifest;
  now?: number;
}

/**
 * The genre-owned persistent shard, as seen by the generic host transport.
 *
 * The farm runtime and the minimal gallery runtime both satisfy this surface.
 * Everything genre-specific (world rules, scenes, commands, interest payload
 * shape) stays behind `world`, the runtime methods and the adapter's
 * `worldInfo` hook.
 */
export interface HostedWorldRuntime<W extends HostedWorldDescriptor = HostedWorldDescriptor> {
  readonly world: W;
  readonly manifest: SignedWorldManifest;
  readonly rulesetHash: string;
  readonly manifestHash: string;
  readonly roomType: string;
  /** Set by the host once the Colyseus room exists. */
  roomId?: string;
  readonly playerCount: number;
  readonly activePubkeys: readonly string[];
  readonly clock: { readonly tick: number; readonly elapsedSeconds: number };
  readonly settings: { readonly tickRateHz: number };
  /** Auth proofs are single-use; the host verifies against this view and consumes through it. */
  readonly ledger: {
    readonly authProofSet: ReadonlySet<string>;
    consumeAuthProof(id: string): boolean;
  };
  joinSession(
    sessionId: string,
    transport: HostedSessionTransport,
    options: HostedJoinSessionOptions,
  ): Promise<HostedJoinResult>;
  leaveSession(sessionId: string): Promise<void>;
  handleCommand(sessionId: string, raw: unknown): Promise<CommandResult & { commandId?: string }>;
  tick(dtMs: number): void;
  flush(): Promise<void>;
  dispose(): Promise<void>;
  markDirty(): void;
  kick(pubkey: string, reason?: string): boolean;
  health(nowSeconds?: number): HostHealth;
  acceptPortal(ticket: PortalTicket, sourceManifest: SignedWorldManifest, nowSeconds?: number): VerificationResult;
  createPlayerExport(playerPubkey: string, nowSeconds?: number): ExportEnvelope;
  importSoft(options: HostedSoftImportOptions): SoftImportResult;
}

/**
 * Resolved host-level settings shared by every genre. These are the fields the
 * transport, directory, offers, portals and moderation surfaces need; a genre
 * config may carry additional world definitions and rules.
 */
export interface ResolvedWorldHostBaseConfig {
  serverId: string;
  url: string;
  dataDir: string;
  region?: string;
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
  manifestTtlSeconds: number;
  origins: string[];
  allowLegacyMove: boolean;
  adminToken?: string;
  trustedSourceManifests: SignedWorldManifest[];
  trustedSourceUrls: string[];
  directoryPeerUrls: string[];
  offerRelayUrls: string[];
  directoryRelayUrls: string[];
}

/** What a runtime is allowed to ask the host-wide moderation service. */
export interface HostedWorldModeration {
  isBanned(pubkey: string): boolean;
  isMuted(pubkey: string): boolean;
}

export interface HostedRuntimeInit<Config, W extends HostedWorldDescriptor> {
  config: Config;
  world: W;
  manifest: SignedWorldManifest;
  moderation: HostedWorldModeration;
  /** Milliseconds clock, injectable by tests. */
  now: () => number;
}

/**
 * A genre package's only entry point into the generic host. The CLI loads an
 * adapter by module specifier; tests pass one directly.
 *
 * `requireHostAdapter` in the CLI checks the runtime shape of this object.
 */
export interface WorldHostAdapter<
  RawConfig = unknown,
  Config = unknown,
  W extends HostedWorldDescriptor = HostedWorldDescriptor,
  R extends HostedWorldRuntime<W> = HostedWorldRuntime<W>,
> {
  /** Stable diagnostic id, e.g. "game-mmorpg" or "game-gallery". */
  readonly id: string;
  /** Parse and validate the genre's raw JSON config (including its worlds). */
  resolveHostConfig(raw: RawConfig): Config;
  /** Resolve the common host-level settings from the genre config. */
  baseConfig(config: Config): ResolvedWorldHostBaseConfig;
  /** The worlds this host should open. */
  worlds(config: Config): readonly W[];
  /** Build and sign the manifest for one world. */
  manifestForWorld(config: Config, world: W, nowSeconds: number): SignedWorldManifest;
  /** Open one persistent shard (load state, take the single-writer lock). */
  createRuntime(init: HostedRuntimeInit<Config, W>): Promise<R>;
  /**
   * Genre-presentation fields merged into the `GET /worlds` entry after the
   * common identity/manifest fields (for example collision, spawn and scene).
   * These are advisory client data and are never signed into the manifest.
   */
  worldInfo(runtime: R): Record<string, unknown>;
}
