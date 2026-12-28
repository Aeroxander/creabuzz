/**
 * Optional integration seams. Nothing in v0 depends on a chain, a trust
 * network, an LLM or a particular profile store; these interfaces only reserve
 * the shapes so a later provider can be added without changing the kernel.
 */

/** Read-only view of hard asset ownership. A real implementation reads an L2/contract registry. */
export interface AssetProvider {
  /** Whether a player owns the asset (and optionally a quantity of it). */
  owns(playerPubkey: string, assetId: string): Promise<boolean>;
  /** Resolve display metadata for an asset the provider knows. */
  describe?(assetId: string): Promise<{ assetId: string; name: string; valueClass: "hard" | "IOU" } | null>;
}

/** Portable player profile source (e.g. a Nostr profile or a directory index). */
export interface PlayerProfileSource {
  getProfile(playerPubkey: string): Promise<{
    pubkey: string;
    displayName?: string;
    avatarUrl?: string;
    about?: string;
    updatedAt?: number;
  } | null>;
}

/** Trust or reputation provider (e.g. Trustgraphs later). Scores are advisory inputs, not bans. */
export interface TrustProvider {
  score(input: { subjectPubkey: string; context?: string }): Promise<{
    score: number;
    /** Human-readable reasons or graph references, so a score is never a black box. */
    signals?: string[];
    computedAt: number;
  } | null>;
}

/** Bounded decision input for an NPC. State changes still go through validated commands. */
export interface NpcDecisionRequest {
  npcId: string;
  worldId: string;
  shardId: string;
  tick: number;
  /** Bounded, caller-supplied facts. Providers must not read authoritative state directly. */
  facts: Record<string, unknown>;
  allowedActions: string[];
  /** Stable seed for reproducible decisions; the server chooses it, not the client. */
  seed: string;
}

/** Optional NPC decision provider (script, Jev, or an LLM-backed service). Never mutates world state. */
export interface NpcDecisionProvider {
  decide(request: NpcDecisionRequest): Promise<{
    action: string;
    /** Optional dialogue/barks; the world is responsible for validating and sanitising output. */
    dialogue?: string;
    confidence?: number;
  } | null>;
}
