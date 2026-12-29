import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildRuleset,
  generateServerKeypair,
  jcs,
  manifestHash,
  PROTOCOL_VERSION,
  serverKeypairFromHex,
  signManifest,
  signOperatorBinding,
  verifyManifest,
  WORLD_OFFER_KIND,
  WORLD_OFFER_TAG,
  worldOfferDTag,
  type JsonValue,
  type ObserverDescriptor,
  type ServerKeypair,
  type ShardDescriptor,
  type SignedWorldManifest,
} from "@creaton/game-framework";

/** Static host configuration, independent of key material. */
export interface WorldHostConfig {
  serverId: string;
  worldId: string;
  name: string;
  description?: string;
  url: string;
  region?: string;
  capacity?: number;
  features?: string[];
  /** Opaque signed gameplay descriptor; passed through to the manifest only when defined. */
  gameplay?: JsonValue;
  gameId?: string;
  engine: string;
  engineVersion: string;
  stateSchemaVersion?: number;
  assetSchemaVersion?: number;
  economyMode?: string;
  rules?: JsonValue;
  shards: ShardDescriptor[];
  observers?: ObserverDescriptor[];
  /** Manifest lifetime in seconds; defaults to one hour. Health later exposes expiry. */
  manifestTtlSeconds?: number;
}

/** Key material supplied to the manifest builder. The operator key is optional. */
export interface HostIdentity {
  keypair: ServerKeypair;
  operatorKeypair?: ServerKeypair;
}

export interface CreateHostManifestOptions {
  /** Unix seconds. Defaults to now. */
  now?: number;
  ttlSeconds?: number;
}

/**
 * Build and sign a world manifest from host configuration. If an operator key
 * is supplied and differs from the server key, an operator binding is signed
 * first and is covered by the server signature.
 */
export function createHostManifest(
  config: WorldHostConfig,
  identity: HostIdentity,
  options: CreateHostManifestOptions = {},
): SignedWorldManifest {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const ttl = options.ttlSeconds ?? config.manifestTtlSeconds ?? 3600;
  if (!Number.isFinite(ttl) || ttl <= 0) throw new Error("host: ttlSeconds must be positive");
  if (!config.shards || config.shards.length === 0) throw new Error("host: at least one shard is required");
  if (!config.engine || !config.engineVersion) throw new Error("host: engine and engineVersion are required");
  const ruleset = buildRuleset({
    gameId: config.gameId ?? config.worldId,
    engine: config.engine,
    engineVersion: config.engineVersion,
    stateSchemaVersion: config.stateSchemaVersion ?? 1,
    assetSchemaVersion: config.assetSchemaVersion ?? 1,
    economyMode: config.economyMode ?? "none",
    rules: config.rules ?? {},
  });
  const operatorPubkey = identity.operatorKeypair?.pubkey ?? identity.keypair.pubkey;
  const binding =
    operatorPubkey === identity.keypair.pubkey
      ? undefined
      : signOperatorBinding(
          {
            serverId: config.serverId,
            serverPubkey: identity.keypair.pubkey,
            operatorPubkey,
            worldId: config.worldId,
            rulesetHash: ruleset.rulesetHash,
          },
          identity.operatorKeypair!.secretKey,
        );
  return signManifest(
    {
      protocolVersion: PROTOCOL_VERSION,
      serverId: config.serverId,
      serverPubkey: identity.keypair.pubkey,
      operatorPubkey,
      ...(binding === undefined ? {} : { operatorSignature: binding }),
      worldId: config.worldId,
      name: config.name,
      ...(config.description === undefined ? {} : { description: config.description }),
      ruleset,
      rulesetHash: ruleset.rulesetHash,
      shards: config.shards,
      ...(config.observers === undefined ? {} : { observers: config.observers }),
      url: config.url,
      ...(config.region === undefined ? {} : { region: config.region }),
      ...(config.capacity === undefined ? {} : { capacity: config.capacity }),
      features: config.features ?? ["portals"],
      ...(config.gameplay === undefined ? {} : { gameplay: config.gameplay }),
      issuedAt: now,
      expiresAt: now + ttl,
    },
    identity.keypair.secretKey,
  );
}

export interface HostOfferDraft {
  kind: typeof WORLD_OFFER_KIND;
  dTag: string;
  tags: string[][];
  /** JCS canonical signed manifest, ready to be used as the event content. */
  content: string;
  manifestHash: string;
  rulesetHash: string;
  expiresAt: number;
}

/**
 * Build the unsigned directory offer fields for one live shard. Signing and
 * publishing belong to the host process (same server key); stale offers are
 * hidden by clients using the expiration/tag checks.
 */
export function buildHostOfferDraft(
  manifest: SignedWorldManifest,
  shardId: string,
  options: { now?: number } = {},
): HostOfferDraft {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const check = verifyManifest(manifest, { now });
  if (!check.ok) throw new Error(`host: manifest invalid (${check.reason})`);
  const shard = manifest.shards.find((candidate) => candidate.shardId === shardId);
  if (!shard || shard.live === false) throw new Error("host: shard is not live in manifest");
  const dTag = worldOfferDTag(manifest, shardId);
  return {
    kind: WORLD_OFFER_KIND,
    dTag,
    tags: [
      ["d", dTag],
      ["t", WORLD_OFFER_TAG],
      ["world", manifest.worldId],
      ["shard", shardId],
      ["server", manifest.serverId],
      ["ruleset", manifest.rulesetHash],
      ["manifest", manifestHash(manifest)],
      ["expiration", String(manifest.expiresAt)],
      ["protocol", PROTOCOL_VERSION],
    ],
    content: jcs(manifest as never),
    manifestHash: manifestHash(manifest),
    rulesetHash: manifest.rulesetHash,
    expiresAt: manifest.expiresAt,
  };
}

export interface HostHealthInput {
  serverId: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  manifestHash: string;
  manifestExpiresAt: number;
  startedAt: number;
  /** Unix seconds. Defaults to now. */
  now?: number;
  tick: number;
  players: number;
  capacity?: number;
}

/** Health snapshot for a running shard. `manifestExpiringSoon` is advisory for operators. */
export interface HostHealth {
  ok: boolean;
  serverId: string;
  worldId: string;
  shardId: string;
  rulesetHash: string;
  manifestHash: string;
  manifestExpiresAt: number;
  manifestExpiresInSeconds: number;
  manifestExpiringSoon: boolean;
  startedAt: number;
  uptimeSeconds: number;
  tick: number;
  players: number;
  capacity?: number;
}

/** Build a host health record; the caller decides when to rotate an expiring manifest. */
export function buildHostHealth(input: HostHealthInput): HostHealth {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const expiresIn = input.manifestExpiresAt - now;
  return {
    ok: expiresIn > 0,
    serverId: input.serverId,
    worldId: input.worldId,
    shardId: input.shardId,
    rulesetHash: input.rulesetHash,
    manifestHash: input.manifestHash,
    manifestExpiresAt: input.manifestExpiresAt,
    manifestExpiresInSeconds: expiresIn,
    manifestExpiringSoon: expiresIn > 0 && expiresIn < 300,
    startedAt: input.startedAt,
    uptimeSeconds: Math.max(0, now - input.startedAt),
    tick: input.tick,
    players: input.players,
    ...(input.capacity === undefined ? {} : { capacity: input.capacity }),
  };
}

/**
 * Load a server key from a hex file, or generate and save one with 0600
 * permissions. Hosting docs tell operators to back this file up; losing it
 * means issuing a rotation with the old key before cut-over.
 */
export async function loadOrCreateServerKeypair(filePath: string): Promise<ServerKeypair> {
  try {
    const raw = await readFile(filePath, "utf8");
    return serverKeypairFromHex(raw.trim());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  const keypair = generateServerKeypair();
  await writeFile(filePath, `${Buffer.from(keypair.secretKey).toString("hex")}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
  return keypair;
}
