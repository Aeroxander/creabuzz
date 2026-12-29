import {
  buildRuleset,
  createPlayerSessionProofEvent,
  createPortalConsentEvent,
  generateServerKeypair,
  PROTOCOL_VERSION,
  serverPublicKey,
  signManifest,
  type NostrEvent,
  type SignedWorldManifest,
  type UnsignedNostrEvent,
  type WorldManifest,
} from "@creaton/game-framework";
import type { FetchLike, HttpResponseLike, NostrSigner } from "../src/index.js";

/** Fixed Unix seconds used by every fixture; must sit inside each manifest's validity window. */
export const NOW = 10_000;

export function makeRuleset() {
  return buildRuleset({
    gameId: "plaza",
    engine: "creaton-world-v1",
    engineVersion: "0.1.0",
    stateSchemaVersion: 1,
    assetSchemaVersion: 1,
    economyMode: "none",
    rules: { maxPlayers: 32 },
  });
}

export function makeManifest(overrides: Partial<WorldManifest> = {}): {
  manifest: SignedWorldManifest;
  secretKey: Uint8Array;
  serverPubkey: string;
} {
  const keypair = generateServerKeypair();
  const ruleset = makeRuleset();
  const manifest: WorldManifest = {
    protocolVersion: PROTOCOL_VERSION,
    serverId: "host-a",
    serverPubkey: keypair.pubkey,
    operatorPubkey: keypair.pubkey,
    worldId: "plaza",
    name: "Plaza",
    ruleset,
    rulesetHash: ruleset.rulesetHash,
    shards: [{ shardId: "main", live: true, roomType: "plaza" }],
    url: "http://localhost:4100",
    features: ["portals", "chat"],
    issuedAt: NOW - 1000,
    expiresAt: NOW + 1000,
    ...overrides,
  };
  return { manifest: signManifest(manifest, keypair.secretKey), secretKey: keypair.secretKey, serverPubkey: keypair.pubkey };
}

interface TemplateContent {
  purpose: string;
  playerPubkey: string;
  serverId?: string;
  worldId?: string;
  shardId?: string;
  rulesetHash?: string;
  sourceServerId?: string;
  targetWorldId?: string;
  targetShardId?: string;
  exportId?: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

/**
 * A test signer backed by the framework's own signed-event builders. It signs
 * exactly the template the SDK hands it (reconstructed from the template
 * content) so tests exercise the real kind-27000 proof and consent shapes.
 */
export function makeSigner(secretKey: Uint8Array, claimedPubkey?: string): NostrSigner {
  const actualPubkey = serverPublicKey(secretKey);
  return {
    getPublicKey: () => claimedPubkey ?? actualPubkey,
    signEvent: (template: UnsignedNostrEvent): NostrEvent => {
      const content = JSON.parse(template.content) as TemplateContent;
      if (content.purpose === "portal-consent") {
        return createPortalConsentEvent(
          {
            rulesetHash: content.rulesetHash ?? "",
            playerPubkey: content.playerPubkey,
            sourceServerId: content.sourceServerId ?? "",
            targetWorldId: content.targetWorldId ?? "",
            ...(content.targetShardId === undefined ? {} : { targetShardId: content.targetShardId }),
            nonce: content.nonce,
            ...(content.exportId === undefined ? {} : { exportId: content.exportId }),
            issuedAt: content.issuedAt,
            expiresAt: content.expiresAt,
          },
          secretKey,
          { now: template.created_at },
        );
      }
      return createPlayerSessionProofEvent(
        {
          purpose: content.purpose as "join" | "portal-accept" | "export" | "import" | "social",
          playerPubkey: content.playerPubkey,
          serverId: content.serverId ?? "",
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

export function jsonResponse(status: number, body: unknown): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

export interface RecordedRequest {
  url: string;
  method: string | undefined;
  headers: Record<string, string> | undefined;
  cache: RequestCache | undefined;
  body: unknown;
}

export type FetchHandler = (request: RecordedRequest) => Promise<HttpResponseLike> | HttpResponseLike;

/** Fetch mock that records JSON POSTs and delegates each URL to a handler. */
export function makeFetch(handler: FetchHandler): { fetch: FetchLike; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const fetch: FetchLike = async (url, init) => {
    const request: RecordedRequest = {
      url,
      method: init?.method,
      headers: init?.headers,
      cache: init?.cache,
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(request);
    return handler(request);
  };
  return { fetch, requests };
}
