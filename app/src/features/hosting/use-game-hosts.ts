import { KIND_GAME_HOST_OFFER } from "@creaton/core/kinds.ts";
import type { NostrEvent } from "@creaton/core/client/nostr-client.ts";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { read } from "../../lib/relay";
import { roomServiceBase } from "../rooms/room-service";

export interface GameHost {
  id: string;
  name: string;
  region: string;
  url: string;
  kind?: "first-party" | "community";
  packages: string[];
  capacity: number;
  online: boolean;
  activeMatches: number;
  vouches?: number;
  trustedVouches?: number;
  lastSeen?: number;
  isolation?: "off" | "docker";
  /** True when a signed kind-37022 offer for this host+URL is on the relay. */
  offerSigned?: boolean;
  offerAt?: number;
}

interface HostOffer {
  hostId: string;
  url: string;
  at: number;
}

function offerOf(event: NostrEvent): HostOffer | null {
  try {
    const value = JSON.parse(event.content) as Record<string, unknown>;
    if (
      value.v !== 1 ||
      typeof value.hostId !== "string" ||
      typeof value.url !== "string"
    ) {
      return null;
    }
    return { hostId: value.hostId, url: value.url, at: event.created_at };
  } catch {
    return null;
  }
}

function isLiveHost(value: unknown): value is GameHost {
  if (!value || typeof value !== "object") return false;
  const host = value as Partial<GameHost>;
  return (
    typeof host.id === "string" &&
    typeof host.url === "string" &&
    Array.isArray(host.packages) &&
    typeof host.capacity === "number" &&
    typeof host.online === "boolean"
  );
}

function merge(
  rawHosts: unknown,
  offers: readonly NostrEvent[],
  packageId: string,
): GameHost[] {
  if (!Array.isArray(rawHosts)) return [];
  const offerById = new Map<string, HostOffer>();
  for (const event of offers) {
    const offer = offerOf(event);
    if (!offer) continue;
    const old = offerById.get(offer.hostId);
    if (!old || offer.at > old.at) offerById.set(offer.hostId, offer);
  }
  const hosts: GameHost[] = [];
  for (const raw of rawHosts) {
    if (!isLiveHost(raw)) continue;
    if (!raw.packages.includes("*") && !raw.packages.includes(packageId)) {
      continue;
    }
    const offer = offerById.get(raw.id);
    const signed = offer !== undefined && offer.url === raw.url;
    hosts.push({
      id: raw.id,
      name: raw.name || raw.id,
      region: raw.region || "",
      url: raw.url,
      kind: raw.kind === "first-party" ? "first-party" : "community",
      packages: raw.packages,
      capacity: raw.capacity,
      online: raw.online,
      activeMatches:
        typeof raw.activeMatches === "number" ? raw.activeMatches : 0,
      ...(typeof raw.vouches === "number" ? { vouches: raw.vouches } : {}),
      ...(typeof raw.trustedVouches === "number"
        ? { trustedVouches: raw.trustedVouches }
        : {}),
      ...(typeof raw.lastSeen === "number" ? { lastSeen: raw.lastSeen } : {}),
      ...(raw.isolation === "docker" ? { isolation: "docker" as const } : {}),
      offerSigned: signed,
      ...(signed ? { offerAt: offer.at } : {}),
    });
  }
  return hosts.sort(
    (a, b) =>
      Number(b.online) - Number(a.online) ||
      Number(b.kind === "first-party") - Number(a.kind === "first-party") ||
      a.activeMatches - b.activeMatches ||
      a.id.localeCompare(b.id),
  );
}

/**
 * Live hosts for one game, plus whether the host has a signed Nostr offer for the same id + URL. The live `/hosts`
 * read is returned immediately; offers merge in when the relay answers, so a slow offer query never hides the list.
 */
export function useGameHosts(packageId: string | undefined) {
  const base = roomServiceBase();
  const hosts = useQuery({
    queryKey: ["game-hosts", packageId ?? null, base],
    enabled: base !== null && packageId !== undefined,
    staleTime: 15_000,
    refetchInterval: 15_000,
    queryFn: async (): Promise<unknown> => {
      if (!base || !packageId) return [];
      const reply = await fetch(`${base}/hosts`);
      if (!reply.ok) throw new Error("hosts");
      return ((await reply.json()) as { hosts?: unknown }).hosts ?? [];
    },
  });
  const offers = useQuery({
    queryKey: ["game-host-offers"],
    enabled: base !== null,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async (): Promise<NostrEvent[]> =>
      read({
        kinds: [KIND_GAME_HOST_OFFER],
        "#t": ["creaton-play-host"],
        limit: 200,
      }).catch(() => []),
  });
  const data = useMemo(
    () => (packageId ? merge(hosts.data, offers.data ?? [], packageId) : []),
    [hosts.data, offers.data, packageId],
  );
  return { data, isPending: hosts.isPending, isError: hosts.isError };
}
