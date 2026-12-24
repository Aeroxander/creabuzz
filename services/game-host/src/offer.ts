/**
 * Optional Nostr host offers: a signed, durable, public statement of what this host offers.
 *
 * The in-memory directory in game-rooms is the live authority for matchmaking (an allowlisted host, heartbeating and
 * with capacity). A host offer is the public discovery record beside it: kind 37022, parameterized replaceable with
 * `d = hostId`, content = the host's id, name, region, public URL, kind, packages and capacity. Any Nostr reader can
 * list the latest offer per host; no relay credential or secret is shared. A host offer is never a credential and does
 * not bypass the allowlist.
 */
import {
  nostrKeyFromText,
  signNostrEvent,
} from "@creaton/core/storage/node-media.ts";
import type { HostDirectoryPayload } from "./directory.js";
import { nip98Authorization } from "./nip98.js";

/** The registered Buzz kind for a Play host offer. Kept in sync with crates/buzz-core/src/kind.rs. */
export const GAME_HOST_OFFER_KIND = 37022;
/** The tag every host offer carries, so a reader can ask the relay for the whole set. */
export const GAME_HOST_OFFER_TAG = "creaton-play-host";

export interface HostOfferContent {
  v: 1;
  hostId: string;
  name: string;
  region: string;
  url: string;
  kind: "first-party" | "community";
  packages: string[];
  capacity: number;
}

/** The signed event for a host's current offer. Same host id + signer replaces the previous offer on the relay. */
export function hostOfferEvent(
  host: HostDirectoryPayload,
  secretKey: Uint8Array,
  createdAt?: number,
) {
  const content: HostOfferContent = {
    v: 1,
    hostId: host.id,
    name: host.name,
    region: host.region,
    url: host.url,
    kind: host.kind ?? "community",
    packages: host.packages,
    capacity: host.capacity,
  };
  return signNostrEvent(
    {
      kind: GAME_HOST_OFFER_KIND,
      tags: [
        ["d", host.id],
        ["t", GAME_HOST_OFFER_TAG],
      ],
      content: JSON.stringify(content),
      ...(createdAt === undefined ? {} : { created_at: createdAt }),
    },
    secretKey,
  );
}

export interface HostOfferPublisherOptions {
  /** HTTP(S) base of the Buzz relay, e.g. `https://relay.example`; `/events` is called on it. */
  relayUrl: string;
  host: HostDirectoryPayload | (() => HostDirectoryPayload);
  /** The host's own Nostr secret key: 64 hex characters or an nsec. */
  secretKey: string;
  /** How often to refresh the replaceable offer; default 5 minutes. */
  intervalMs?: number;
  fetchImpl?: typeof fetch;
  onError?: (message: string, error?: unknown) => void;
}

export class HostOfferPublisher {
  private readonly relayUrl: string;
  private readonly host: () => HostDirectoryPayload;
  private readonly secretKey: Uint8Array;
  private readonly intervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly onError: (message: string, error?: unknown) => void;
  private timer?: NodeJS.Timeout;
  private running = false;
  private generation = 0;

  constructor(options: HostOfferPublisherOptions) {
    const relay = options.relayUrl.trim().replace(/\/+$/, "");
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
    this.relayUrl = relay;
    this.host =
      typeof options.host === "function"
        ? options.host
        : () => options.host as HostDirectoryPayload;
    // Throws a sentence without the key when it is not a valid secret key.
    this.secretKey = nostrKeyFromText(options.secretKey);
    this.intervalMs = Math.max(1_000, options.intervalMs ?? 5 * 60_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onError = options.onError ?? (() => {});
  }

  /** Publish now, then on an unref'd interval while running. Safe to call once. */
  start(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    void this.publish();
    this.timer = setInterval(() => {
      if (this.running && this.generation === generation) void this.publish();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One publish attempt. Returns whether the relay accepted the signed event. */
  async publish(): Promise<boolean> {
    const event = hostOfferEvent(this.host(), this.secretKey);
    const url = `${this.relayUrl}/events`;
    const body = JSON.stringify(event);
    try {
      const response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: nip98Authorization(url, "POST", body, this.secretKey),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        this.onError(
          `game-host: Nostr host offer was refused (${response.status})`,
        );
        return false;
      }
      return true;
    } catch (error) {
      this.onError("game-host: Nostr host offer could not be published", error);
      return false;
    }
  }
}
