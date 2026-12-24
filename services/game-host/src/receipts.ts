/**
 * Optional public match receipts on Nostr: a host copies the platform-signed receipts it earned from
 * `GET /hosts/:id/receipts` into its own signed events (kind 37023, parameterized replaceable, `d` = match key).
 *
 * The platform receipt inside the content is the authority (verify with the `/game-keys` public key); the host's event
 * signature only says who published it. A host only republishes receipts whose platform signature and host id check
 * out. This is the public ledger beside the host's private `/hosts/:id/receipts` view; it moves no money.
 */
import {
  type MatchReceiptClaims,
  verifyMatchReceipt,
} from "@creaton/core/play/match-receipt.ts";
import {
  nostrKeyFromText,
  signNostrEvent,
} from "@creaton/core/storage/node-media.ts";
import { nip98Authorization } from "./nip98.js";

/** Kept in sync with crates/buzz-core/src/kind.rs. */
export const GAME_MATCH_RECEIPT_KIND = 37023;
export const GAME_MATCH_RECEIPT_TAG = "creaton-play-receipt";

export type HostReceiptEntry = MatchReceiptClaims & { receipt: string };

export interface HostReceiptPublisherOptions {
  /** Matchmaker base; `GET /hosts/:hostId/receipts` is called on it. */
  roomsUrl: string;
  hostId: string;
  /** Platform public key (base64url raw 32 bytes) for verifying the receipt before publishing. */
  publicKey: string;
  /** HTTP(S) relay base, e.g. `https://relay.example`; `/events` is called on it. */
  relayUrl: string;
  /** The host's own Nostr secret key: 64 hex characters or an nsec. */
  secretKey: string;
  /** Poll interval for new receipts; default 30 seconds. */
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  onPublished?: (entry: HostReceiptEntry) => void;
  onError?: (message: string, error?: unknown) => void;
}

function validRelay(value: string): string {
  const relay = value.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(relay);
  } catch {
    throw new Error("The Nostr relay URL is not a URL.");
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(
      "The Nostr relay URL must be an http(s) URL without credentials.",
    );
  }
  return relay;
}

/** The host-signed event carrying a platform-signed receipt. `d` = match key, so updates replace cleanly. */
export function hostReceiptEvent(
  entry: HostReceiptEntry,
  secretKey: Uint8Array,
  createdAt?: number,
) {
  const content = {
    v: 1,
    receipt: entry.receipt,
    matchKey: entry.matchKey,
    packageId: entry.packageId,
    hostId: entry.hostId,
    hostKind: entry.hostKind,
    hostShareBps: entry.hostShareBps,
    roomId: entry.roomId,
    issuedAt: entry.issuedAt,
  };
  return signNostrEvent(
    {
      kind: GAME_MATCH_RECEIPT_KIND,
      tags: [
        ["d", entry.matchKey],
        ["t", GAME_MATCH_RECEIPT_TAG],
      ],
      content: JSON.stringify(content),
      ...(createdAt === undefined ? {} : { created_at: createdAt }),
    },
    secretKey,
  );
}

export class HostReceiptPublisher {
  private readonly roomsUrl: string;
  private readonly hostId: string;
  private readonly publicKey: string;
  private readonly relayUrl: string;
  private readonly secretKey: Uint8Array;
  private readonly intervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onPublished: (entry: HostReceiptEntry) => void;
  private readonly onError: (message: string, error?: unknown) => void;
  private readonly seen = new Set<string>();
  private timer?: NodeJS.Timeout;
  private running = false;
  private generation = 0;

  constructor(options: HostReceiptPublisherOptions) {
    this.roomsUrl = options.roomsUrl.replace(/\/+$/, "");
    this.hostId = options.hostId;
    this.publicKey = options.publicKey;
    this.relayUrl = validRelay(options.relayUrl);
    this.secretKey = nostrKeyFromText(options.secretKey);
    this.intervalMs = Math.max(2_000, options.intervalMs ?? 30_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onPublished = options.onPublished ?? (() => {});
    this.onError = options.onError ?? (() => {});
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    void this.publishNew();
    this.timer = setInterval(() => {
      if (this.running && this.generation === generation)
        void this.publishNew();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * Read the host's ledger, verify each receipt with the platform key, and publish the ones not yet sent. Returns the
   * match keys published in this pass. A receipt for another host, an invalid signature, or a refused relay is
   * reported/skipped and never marked seen, so a later poll can retry.
   */
  async publishNew(): Promise<string[]> {
    let rows: unknown;
    try {
      const response = await this.fetchImpl(
        `${this.roomsUrl}/hosts/${encodeURIComponent(this.hostId)}/receipts`,
        { signal: AbortSignal.timeout(5_000) },
      );
      if (!response.ok) {
        this.onError(
          `game-host: host receipts were refused (${response.status})`,
        );
        return [];
      }
      const body = (await response.json()) as { receipts?: unknown };
      rows = body.receipts;
    } catch (error) {
      this.onError("game-host: host receipts could not be read", error);
      return [];
    }
    if (!Array.isArray(rows)) {
      this.onError("game-host: host receipts were not a list");
      return [];
    }
    const published: string[] = [];
    for (const row of rows) {
      // Cap the work per pass after skipping receipts already seen, so a long ledger is not starved by its newest 100.
      if (published.length >= 100) break;
      const token =
        row && typeof row === "object"
          ? (row as { receipt?: unknown }).receipt
          : null;
      if (typeof token !== "string" || this.seen.has(token)) continue;
      const claims = verifyMatchReceipt(token, this.publicKey);
      if (!claims || claims.hostId !== this.hostId) {
        this.onError(
          `game-host: skipped a receipt that did not verify for ${this.hostId}`,
        );
        continue;
      }
      const entry: HostReceiptEntry = { ...claims, receipt: token };
      const event = hostReceiptEvent(entry, this.secretKey);
      try {
        const url = `${this.relayUrl}/events`;
        const body = JSON.stringify(event);
        const response = await this.fetchImpl(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: nip98Authorization(
              url,
              "POST",
              body,
              this.secretKey,
            ),
          },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          this.onError(
            `game-host: Nostr match receipt was refused (${response.status})`,
          );
          continue;
        }
      } catch (error) {
        this.onError(
          "game-host: Nostr match receipt could not be published",
          error,
        );
        continue;
      }
      this.seen.add(token);
      published.push(entry.matchKey);
      this.onPublished(entry);
    }
    return published;
  }
}
