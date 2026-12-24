import {
  type MatchReceiptClaims,
  signMatchReceipt,
} from "@creaton/core/play/match-receipt.ts";
import {
  matchKeyToBytes32,
  signMatchAttestation,
} from "@creaton/core/play/match-attestation.ts";
import {
  DEV_MATCH_TICKET_SEED,
  matchPublicKeyFromSeed,
  signMatchTicket,
  verifyMatchTicket,
} from "@creaton/core/play/match-ticket.ts";
import {
  type GameHostingManifest,
  gameHostingTerms,
  parseGameManifest,
} from "@creaton/core/project/game-package.ts";

/**
 * The Play matchmaker: a verified-host directory plus signed join tickets.
 *
 * Hosts run authoritative room servers (first-party or creator hosts). The lobby asks this service to find a host for
 * a game package, has the host open a room keyed by the lobby id, and gets a short-lived signed ticket for the player.
 * Players then connect directly to the host (or its tunnel) with that ticket.
 */

export const HOST_TTL_MS = 35_000;
/** A match assignment older than this is not reused. The host still owns the room; this only bounds our directory. */
export const MATCH_TTL_MS = 4 * 60 * 60 * 1_000;
/** How long "players wanted this package but no host served it" stays on the hosting board. */
export const DEMAND_TTL_MS = 60 * 60 * 1_000;
/** How long a package's manifest hosting policy is cached before asking the content host again. */
export const HOSTING_TTL_MS = 60_000;

export type HostKind = "first-party" | "community";

const DEFAULT_HOSTING: GameHostingManifest = {
  community: true,
  hostShareBps: 2500,
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export type HostIsolation = "off" | "docker";

export interface HostRegistration {
  id: string;
  name: string;
  region: string;
  url: string;
  packages: string[];
  capacity: number;
  /** `first-party` may host a package whose creator turned community hosting off; `community` may not. */
  kind: HostKind;
  /** EVM address that receives the host's share of attributed item sales. */
  payout?: string;
  /** Which execution boundary the host reports; `off` is trusted-only, `docker` is the open-registration mode. */
  isolation?: HostIsolation;
}

export interface HostRecord extends HostRegistration {
  lastSeen: number;
}

export interface MatchRecord {
  matchKey: string;
  hostId: string;
  endpoint: string;
  roomId: string;
  roomName: string;
  packageId: string;
  createdAt: number;
  /** Terms recorded for this match, from the package manifest at creation time. */
  hostShareBps: number;
  hostKind: HostKind;
  /** The host's EVM payout address, when registered. */
  hostPayout?: string;
}

export interface MatchRequest {
  matchKey?: unknown;
  packageId?: unknown;
  name?: unknown;
  player?: unknown;
  /** A host the player picked in the game-page host list; it must be live and eligible. */
  preferredHostId?: unknown;
}

export interface MatchResponse {
  matchKey: string;
  hostId: string;
  endpoint: string;
  roomId: string;
  roomName: string;
  packageId: string;
  ticket: string;
  /** The host's share of the creator's hosting-side revenue, in basis points; split at attributed purchase when attested. */
  hostShareBps: number;
  hostKind: HostKind;
  /** A platform-signed receipt of this match and the terms; verify with verifyMatchReceipt and the /game-keys public key. */
  receipt: string;
  /** The host's EVM payout address (present when the host registered one). */
  hostPayout?: string;
  /** EIP-712 signature from matchAttestor over the match key, package, hostPayout and hostShareBps; pass to item purchases. */
  attestation?: string;
}

export interface MatchmakerOptions {
  /** Host ids allowed to register; `*` allows any (local/dev only). Empty allows none. */
  hostAllowlist: readonly string[];
  /** Platform Ed25519 seed (base64url) for signed join tickets. */
  ticketSeed?: string;
  /** Shared bearer token sent on host control calls; absent for local/dev open hosts. */
  hostToken?: string;
  /** Content host base for reading package hosting policy; unset defaults every package to community hosting. */
  contentUrl?: string;
  /** Open-registration guard: reject hosts that do not report `docker` isolation. */
  requireDockerIsolation?: boolean;
  /** Allow community hosts to register without being on the allowlist. First-party hosts stay allowlisted. */
  openHosts?: boolean;
  /** EVM key and item-store context for signing the host-share attestation returned with a match. */
  matchAttestation?: {
    /** 0x-prefixed 32-byte EVM secret; its address must be GameItems.matchAttestor. */
    key: string;
    chainId: number;
    itemStore: string;
  };
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface MatchmakerResult {
  status: number;
  body: unknown;
}

export interface HostingOpportunity {
  packageId: string;
  /** Failed match requests for this package in the last hour. */
  wanted: number;
  lastWantedAt: number;
  onlineHosts: number;
  activeMatches: number;
}

/** The allowlist from `BUZZ_GAME_HOST_ALLOWLIST`: comma-separated host ids, or `*`. Empty means no host is trusted. */
export function hostAllowlistFromEnv(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

function cleanPackages(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length > 1_000) return null;
  const packages: string[] = [];
  for (const entry of value) {
    if (entry === "*") {
      packages.push("*");
      continue;
    }
    if (typeof entry !== "string" || !HEX64.test(entry)) return null;
    packages.push(entry);
  }
  return [...new Set(packages)];
}

function cleanUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return value.replace(/\/+$/, "");
}

export class Matchmaker {
  private readonly hosts = new Map<string, HostRecord>();
  private readonly matches = new Map<string, MatchRecord>();
  private readonly wanted = new Map<
    string,
    { wanted: number; lastWantedAt: number }
  >();
  private readonly creating = new Map<
    string,
    { packageId: string; promise: Promise<MatchmakerResult> }
  >();
  /** Players the host reported actually joining a match: matchKey → player pubkey → joined time. */
  private readonly participants = new Map<string, Map<string, number>>();
  /** Players who have joined a first-party host at least once (used as a seed signal for host vouches). */
  private readonly firstPartyPlayers = new Set<string>();
  private readonly allowlist: Set<string>;
  private readonly ticketSeed: string;
  private readonly hostToken: string;
  private readonly contentUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly matchAttestation?: MatchmakerOptions["matchAttestation"];
  private readonly requireDockerIsolation: boolean;
  private readonly openHosts: boolean;
  private readonly hosting = new Map<
    string,
    { policy: GameHostingManifest; at: number }
  >();

  constructor(options: MatchmakerOptions) {
    this.allowlist = new Set(options.hostAllowlist);
    this.ticketSeed = options.ticketSeed ?? DEV_MATCH_TICKET_SEED;
    this.hostToken = options.hostToken ?? "";
    this.contentUrl = (options.contentUrl ?? "").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.matchAttestation = options.matchAttestation;
    this.requireDockerIsolation = options.requireDockerIsolation ?? false;
    this.openHosts = options.openHosts ?? false;
  }

  publicKey(): string {
    return matchPublicKeyFromSeed(this.ticketSeed);
  }

  register(body: unknown): MatchmakerResult {
    const registration = this.parseRegistration(body);
    if (!registration) return { status: 400, body: { error: "bad_host" } };
    const explicitlyAllowed = this.allowlist.has(registration.id);
    if (!this.openHosts && !this.allowlist.has("*") && !explicitlyAllowed) {
      return { status: 403, body: { error: "host_not_verified" } };
    }
    if (
      registration.kind === "first-party" &&
      this.openHosts &&
      !explicitlyAllowed
    ) {
      // Open registration admits community hosts only; an "official" badge must be granted by the operator.
      return { status: 403, body: { error: "first_party_not_verified" } };
    }
    if (this.requireDockerIsolation && registration.isolation !== "docker") {
      return { status: 403, body: { error: "isolation_required" } };
    }
    // A fresh registration means a (re)started host: old rooms on it are gone. Forget the lobby assignments so the
    // next /matches asks the host for a live room instead of handing out a dead room id.
    for (const [matchKey, match] of this.matches) {
      if (match.hostId === registration.id) this.matches.delete(matchKey);
    }
    this.hosts.set(registration.id, { ...registration, lastSeen: this.now() });
    return { status: 200, body: { ok: true, id: registration.id } };
  }

  heartbeat(body: unknown): MatchmakerResult {
    if (!isRecord(body) || typeof body.id !== "string" || !ID.test(body.id)) {
      return { status: 400, body: { error: "bad_host" } };
    }
    const host = this.hosts.get(body.id);
    if (!host) return { status: 404, body: { error: "host_not_registered" } };
    host.lastSeen = this.now();
    const packages =
      body.packages === undefined ? null : cleanPackages(body.packages);
    if (packages) host.packages = packages;
    if (typeof body.capacity === "number" && Number.isInteger(body.capacity)) {
      host.capacity = Math.min(64, Math.max(1, body.capacity));
    }
    if (body.isolation !== undefined) {
      if (body.isolation !== "off" && body.isolation !== "docker") {
        return { status: 400, body: { error: "bad_host" } };
      }
      host.isolation = body.isolation;
    }
    if (body.payout !== undefined) {
      if (
        typeof body.payout !== "string" ||
        !/^0x[0-9a-fA-F]{40}$/.test(body.payout) ||
        /^0x0{40}$/.test(body.payout)
      ) {
        return { status: 400, body: { error: "bad_host" } };
      }
      host.payout = body.payout;
    }
    return { status: 200, body: { ok: true, id: host.id } };
  }

  list(): Array<HostRecord & { online: boolean; activeMatches: number }> {
    this.prune();
    return [...this.hosts.values()].map((host) => ({
      ...host,
      online: this.now() - host.lastSeen <= HOST_TTL_MS,
      activeMatches: this.activeMatches(host.id),
    }));
  }

  /** The platform-signed receipts of the matches this host served (newest first), for its ledger. */
  receiptsForHost(
    hostId: string,
  ): Array<{ receipt: string } & MatchReceiptClaims> {
    this.prune();
    return [...this.matches.values()]
      .filter((match) => match.hostId === hostId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((match) => this.receiptFor(match));
  }

  /** Drop hosts that stopped heartbeating, stale assignments and old demand. */
  prune(): void {
    const now = this.now();
    for (const [id, host] of this.hosts) {
      if (now - host.lastSeen > HOST_TTL_MS) this.hosts.delete(id);
    }
    for (const [matchKey, match] of this.matches) {
      if (now - match.createdAt > MATCH_TTL_MS) this.matches.delete(matchKey);
    }
    for (const [packageId, entry] of this.wanted) {
      if (now - entry.lastWantedAt > DEMAND_TTL_MS)
        this.wanted.delete(packageId);
    }
  }

  /** Games players have recently tried to start without finding a host, for community hosters to pick up. */
  opportunities(): HostingOpportunity[] {
    this.prune();
    const now = this.now();
    const online = [...this.hosts.values()].filter(
      (host) => now - host.lastSeen <= HOST_TTL_MS,
    );
    const rows: HostingOpportunity[] = [];
    for (const [packageId, entry] of this.wanted) {
      const hosts = online.filter(
        (host) =>
          host.packages.includes("*") || host.packages.includes(packageId),
      ).length;
      let activeMatches = 0;
      for (const match of this.matches.values()) {
        if (match.packageId === packageId) activeMatches += 1;
      }
      rows.push({
        packageId,
        wanted: entry.wanted,
        lastWantedAt: entry.lastWantedAt,
        onlineHosts: hosts,
        activeMatches,
      });
    }
    rows.sort(
      (a, b) =>
        b.wanted - a.wanted ||
        a.onlineHosts - b.onlineHosts ||
        b.lastWantedAt - a.lastWantedAt,
    );
    return rows;
  }

  private recordWanted(packageId: string): void {
    const entry = this.wanted.get(packageId);
    if (entry) {
      entry.wanted += 1;
      entry.lastWantedAt = this.now();
    } else {
      this.wanted.set(packageId, { wanted: 1, lastWantedAt: this.now() });
    }
  }

  async createMatch(body: unknown): Promise<MatchmakerResult> {
    this.prune();
    if (!isRecord(body)) return { status: 400, body: { error: "bad_match" } };
    const matchKey = (body as MatchRequest).matchKey;
    const packageId = (body as MatchRequest).packageId;
    if (typeof matchKey !== "string" || !ID.test(matchKey)) {
      return { status: 400, body: { error: "bad_match" } };
    }
    if (typeof packageId !== "string" || !HEX64.test(packageId)) {
      return { status: 400, body: { error: "bad_package" } };
    }
    const name = cleanName((body as MatchRequest).name) || "Player";
    const rawPreferred = (body as MatchRequest).preferredHostId;
    const preferredHostId =
      typeof rawPreferred === "string" && ID.test(rawPreferred)
        ? rawPreferred
        : undefined;
    const rawPlayer = (body as MatchRequest).player;
    const player =
      typeof rawPlayer === "string" && HEX64.test(rawPlayer)
        ? rawPlayer
        : undefined;

    const existing = this.matches.get(matchKey);
    if (existing && existing.packageId !== packageId) {
      return { status: 409, body: { error: "match_conflict" } };
    }

    // Coalesce only the room creation; every player still gets a ticket with their own name and player key.
    const pending = this.creating.get(matchKey);
    if (pending) {
      if (pending.packageId !== packageId) {
        return { status: 409, body: { error: "match_conflict" } };
      }
      const result = await pending.promise;
      if (result.status !== 200) {
        if (result.status === 503) this.recordWanted(packageId);
        return result;
      }
      const match = this.matches.get(matchKey);
      if (!match || match.packageId !== packageId) {
        return { status: 409, body: { error: "match_conflict" } };
      }
      return this.ticketFor(match, name, player);
    }

    const work = this.findOrCreate(
      matchKey,
      packageId,
      name,
      player,
      preferredHostId,
    );
    const entry = { packageId, promise: work };
    this.creating.set(matchKey, entry);
    try {
      const result = await work;
      if (result.status === 503) this.recordWanted(packageId);
      return result;
    } finally {
      if (this.creating.get(matchKey) === entry) this.creating.delete(matchKey);
    }
  }

  private async findOrCreate(
    matchKey: string,
    packageId: string,
    name: string,
    player: string | undefined,
    preferredHostId?: string,
  ): Promise<MatchmakerResult> {
    const policy = await this.policyFor(packageId);
    const existing = this.matches.get(matchKey);
    if (existing && existing.packageId !== packageId) {
      return { status: 409, body: { error: "match_conflict" } };
    }
    if (existing) {
      const host = this.hosts.get(existing.hostId);
      if (
        host &&
        this.now() - host.lastSeen <= HOST_TTL_MS &&
        this.hostEligible(host, policy)
      ) {
        // The host is the source of truth: its ensure() is idempotent for a live room and recreates a disposed one.
        const current = await this.askHost(host, matchKey, packageId);
        if (current.status === 200) {
          const body = current.body as { roomId: string; roomName: string };
          existing.roomId = body.roomId;
          existing.roomName = body.roomName;
          existing.hostPayout = host.payout;
          return this.ticketFor(existing, name, player);
        }
      }
      this.matches.delete(matchKey);
    }

    const hosts = this.chooseHosts(packageId, policy, preferredHostId);
    if (hosts.length === 0) {
      return {
        status: 503,
        body: {
          error: preferredHostId
            ? "preferred_host_unavailable"
            : "no_host",
        },
      };
    }
    let last: MatchmakerResult = { status: 503, body: { error: "no_host" } };
    for (const host of hosts) {
      const created = await this.askHost(host, matchKey, packageId);
      if (created.status !== 200) {
        last = created;
        continue;
      }
      const room = created.body as { roomId: string; roomName: string };
      const match: MatchRecord = {
        matchKey,
        hostId: host.id,
        endpoint: host.url,
        roomId: room.roomId,
        roomName: room.roomName,
        packageId,
        createdAt: this.now(),
        hostShareBps: policy.hostShareBps,
        hostKind: host.kind,
        ...(host.payout ? { hostPayout: host.payout } : {}),
      };
      this.matches.set(matchKey, match);
      return this.ticketFor(match, name, player);
    }
    return last.status === 502
      ? last
      : { status: 503, body: { error: "no_host" } };
  }

  /** Ask a host to open or confirm the room for this lobby. The host enforces its own live-room capacity. */
  private async askHost(
    host: HostRecord,
    matchKey: string,
    packageId: string,
  ): Promise<MatchmakerResult> {
    let created: { roomId?: unknown; roomName?: unknown };
    try {
      const response = await this.fetchImpl(`${host.url}/__host/matches`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.hostToken
            ? { Authorization: `Bearer ${this.hostToken}` }
            : {}),
        },
        body: JSON.stringify({ matchKey, packageId }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        let code = "";
        try {
          const body: unknown = await response.json();
          if (isRecord(body) && typeof body.error === "string") {
            code = body.error;
          }
        } catch {
          // A non-JSON refusal is still a refusal.
        }
        if (response.status === 503 || code === "at_capacity") {
          return { status: 503, body: { error: "at_capacity" } };
        }
        return {
          status: 502,
          body: {
            error:
              code === "package_not_found" ? "host_no_package" : "host_refused",
          },
        };
      }
      created = (await response.json()) as {
        roomId?: unknown;
        roomName?: unknown;
      };
    } catch {
      return { status: 502, body: { error: "host_unreachable" } };
    }
    if (
      typeof created.roomId !== "string" ||
      !ID.test(created.roomId) ||
      typeof created.roomName !== "string" ||
      created.roomName === ""
    ) {
      return { status: 502, body: { error: "host_bad_reply" } };
    }
    return {
      status: 200,
      body: { roomId: created.roomId, roomName: created.roomName },
    };
  }

  /**
   * Record the host's confirmation that a ticket holder actually joined its room. The ticket signature is the
   * platform's proof; the ticket is never echoed back or published. Idempotent per match + player.
   */
  recordParticipant(
    matchKey: string,
    ticket: unknown,
    hostId?: unknown,
  ): MatchmakerResult {
    if (typeof ticket !== "string" || ticket === "") {
      return { status: 400, body: { error: "bad_ticket" } };
    }
    const nowSeconds = Math.floor(this.now() / 1_000);
    const claims = verifyMatchTicket(ticket, this.publicKey(), nowSeconds);
    if (!claims || claims.matchKey !== matchKey) {
      return { status: 403, body: { error: "invalid_ticket" } };
    }
    const match = this.matches.get(matchKey);
    if (!match) return { status: 404, body: { error: "match_not_found" } };
    if (claims.roomId !== match.roomId) {
      return { status: 403, body: { error: "invalid_ticket" } };
    }
    if (hostId !== undefined && hostId !== match.hostId) {
      return { status: 403, body: { error: "wrong_host" } };
    }
    if (!claims.player) {
      return { status: 400, body: { error: "participation_requires_player" } };
    }
    let joined = this.participants.get(matchKey);
    if (!joined) {
      joined = new Map();
      this.participants.set(matchKey, joined);
    }
    joined.set(claims.player.toLowerCase(), nowSeconds * 1_000);
    if (match.hostKind === "first-party") {
      this.firstPartyPlayers.add(claims.player.toLowerCase());
    }
    return {
      status: 200,
      body: {
        ok: true,
        player: claims.player.toLowerCase(),
        hostId: match.hostId,
        packageId: match.packageId,
      },
    };
  }

  /** Resolve a ticket to a host-vouch target only when this player was reported joined to that exact host. */
  vouchTarget(
    ticket: unknown,
    hostId: string,
  ): { match: MatchRecord; player: string } | null {
    if (typeof ticket !== "string" || ticket === "") return null;
    const claims = verifyMatchTicket(
      ticket,
      this.publicKey(),
      Math.floor(this.now() / 1_000),
    );
    if (!claims || !claims.player) return null;
    const match = this.matches.get(claims.matchKey);
    if (!match || match.hostId !== hostId || claims.roomId !== match.roomId) {
      return null;
    }
    const player = claims.player.toLowerCase();
    if (!this.participants.get(claims.matchKey)?.has(player)) return null;
    return { match, player };
  }

  hasFirstPartyParticipation(player: string): boolean {
    return this.firstPartyPlayers.has(player.toLowerCase());
  }

  private ticketFor(
    match: MatchRecord,
    name: string,
    player: string | undefined,
  ): MatchmakerResult {
    const ticket = signMatchTicket(
      {
        matchKey: match.matchKey,
        roomId: match.roomId,
        name,
        ...(player ? { player } : {}),
      },
      this.ticketSeed,
      Math.floor(this.now() / 1_000),
    );
    const receipt = this.receiptFor(match).receipt;
    const attestation = this.attestationFor(match);
    return {
      status: 200,
      body: {
        matchKey: match.matchKey,
        hostId: match.hostId,
        endpoint: match.endpoint,
        roomId: match.roomId,
        roomName: match.roomName,
        packageId: match.packageId,
        ticket,
        hostShareBps: match.hostShareBps,
        hostKind: match.hostKind,
        receipt,
        ...(match.hostPayout ? { hostPayout: match.hostPayout } : {}),
        ...(attestation ? { attestation } : {}),
      } satisfies MatchResponse,
    };
  }

  /** Sign one match's host-share attestation when the host has a payout and the store/attestor are configured. */
  private attestationFor(match: MatchRecord): string | undefined {
    if (
      !this.matchAttestation ||
      !match.hostPayout ||
      match.hostShareBps > 10_000
    )
      return undefined;
    try {
      return signMatchAttestation(
        {
          chainId: this.matchAttestation.chainId,
          itemStore: this.matchAttestation.itemStore,
          matchKey: matchKeyToBytes32(match.matchKey),
          packageId: match.packageId,
          host: match.hostPayout,
          hostShareBps: match.hostShareBps,
        },
        this.matchAttestation.key,
      );
    } catch {
      // A malformed attestor config must not break matchmaking; no attestation means purchases stay unattributed.
      return undefined;
    }
  }

  private hostEligible(host: HostRecord, policy: GameHostingManifest): boolean {
    return policy.community || host.kind === "first-party";
  }

  private receiptFor(
    match: MatchRecord,
  ): { receipt: string } & MatchReceiptClaims {
    const claims: MatchReceiptClaims = {
      v: 1,
      kind: "match-receipt",
      matchKey: match.matchKey,
      packageId: match.packageId,
      hostId: match.hostId,
      hostKind: match.hostKind,
      hostShareBps: match.hostShareBps,
      roomId: match.roomId,
      issuedAt: Math.floor(match.createdAt / 1_000),
    };
    return {
      ...claims,
      receipt: signMatchReceipt(
        {
          matchKey: match.matchKey,
          packageId: match.packageId,
          hostId: match.hostId,
          hostKind: match.hostKind,
          hostShareBps: match.hostShareBps,
          roomId: match.roomId,
          issuedAt: claims.issuedAt,
        },
        this.ticketSeed,
      ),
    };
  }

  private chooseHosts(
    packageId: string,
    policy: GameHostingManifest,
    preferredHostId?: string,
  ): HostRecord[] {
    const now = this.now();
    const candidates = [...this.hosts.values()]
      .filter((host) => now - host.lastSeen <= HOST_TTL_MS)
      .filter(
        (host) =>
          host.packages.includes("*") || host.packages.includes(packageId),
      )
      .filter((host) => this.hostEligible(host, policy));
    if (preferredHostId) {
      const preferred = candidates.filter((host) => host.id === preferredHostId);
      return preferred;
    }
    candidates.sort(
      (a, b) =>
        this.activeMatches(a.id) - this.activeMatches(b.id) ||
        b.lastSeen - a.lastSeen ||
        a.id.localeCompare(b.id),
    );
    return candidates;
  }

  private activeMatches(hostId: string): number {
    let count = 0;
    for (const match of this.matches.values()) {
      if (match.hostId === hostId) count += 1;
    }
    return count;
  }

  private parseRegistration(body: unknown): HostRegistration | null {
    if (!isRecord(body)) return null;
    if (typeof body.id !== "string" || !ID.test(body.id)) return null;
    if (typeof body.name !== "string" || body.name.trim() === "") return null;
    if (typeof body.region !== "string" || body.region.trim() === "")
      return null;
    const url = cleanUrl(body.url);
    if (url === null) return null;
    const packages = cleanPackages(body.packages);
    if (packages === null) return null;
    const capacity =
      body.capacity === undefined
        ? 4
        : typeof body.capacity === "number" &&
            Number.isInteger(body.capacity) &&
            body.capacity >= 1 &&
            body.capacity <= 64
          ? body.capacity
          : Number.NaN;
    if (Number.isNaN(capacity)) return null;
    const kind =
      body.kind === undefined
        ? "community"
        : body.kind === "first-party" || body.kind === "community"
          ? body.kind
          : null;
    if (kind === null) return null;
    let isolation: HostIsolation | undefined;
    if (body.isolation !== undefined) {
      if (body.isolation !== "off" && body.isolation !== "docker") return null;
      isolation = body.isolation;
    }
    let payout: string | undefined;
    if (body.payout !== undefined) {
      if (
        typeof body.payout !== "string" ||
        !/^0x[0-9a-fA-F]{40}$/.test(body.payout) ||
        /^0x0{40}$/.test(body.payout)
      ) {
        return null;
      }
      payout = body.payout;
    }
    return {
      id: body.id,
      name: body.name.trim().slice(0, 80),
      region: body.region.trim().slice(0, 32),
      url,
      packages,
      capacity,
      kind,
      ...(payout ? { payout } : {}),
      ...(isolation ? { isolation } : {}),
    };
  }

  /** Read a package's hosting policy from its manifest. No content URL or an unavailable host fails closed for community hosts. */
  private async policyFor(packageId: string): Promise<GameHostingManifest> {
    const cached = this.hosting.get(packageId);
    if (cached && this.now() - cached.at < HOSTING_TTL_MS) return cached.policy;
    if (this.contentUrl === "") {
      const policy = { ...DEFAULT_HOSTING };
      this.hosting.set(packageId, { policy, at: this.now() });
      return policy;
    }
    try {
      const response = await this.fetchImpl(
        `${this.contentUrl}/g/${packageId}/game.json`,
        { signal: AbortSignal.timeout(5_000) },
      );
      if (!response.ok) throw new Error("manifest unavailable");
      const manifest = parseGameManifest(await response.json());
      if (!manifest) throw new Error("manifest invalid");
      const policy = gameHostingTerms(manifest);
      this.hosting.set(packageId, { policy, at: this.now() });
      return policy;
    } catch {
      // An unreadable manifest must not bypass a creator's choice: only a first-party host may serve it until it is readable.
      return cached ? cached.policy : { community: false, hostShareBps: 2500 };
    }
  }
}
