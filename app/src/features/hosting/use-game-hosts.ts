import { KIND_GAME_HOST_OFFER } from "@creaton/core/kinds.ts";
import type { NostrEvent } from "@creaton/core/client/nostr-client.ts";
import { useQuery } from "@tanstack/react-query";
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

/** Live hosts for one game, plus whether the host has a signed Nostr offer for the same id + URL. */
export function useGameHosts(packageId: string | undefined) {
  const base = roomServiceBase();
  return useQuery({
    queryKey: ["game-hosts", packageId ?? null, base],
    enabled: base !== null && packageId !== undefined,
    staleTime: 15_000,
    refetchInterval: 15_000,
    queryFn: async (): Promise<GameHost[]> => {
      if (!base || !packageId) return [];
      const [hostReply, offers] = await Promise.all([
        fetch(`${base}/hosts`).then((reply) =>
          reply.ok ? reply.json() : Promise.reject(new Error("hosts")),
        ),
        read({
          kinds: [KIND_GAME_HOST_OFFER],
          "#t": ["creaton-play-host"],
          limit: 200,
        }).catch(() => [] as NostrEvent[]),
      ]);
      const rawHosts = (hostReply as { hosts?: unknown }).hosts;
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
        if (!raw || typeof raw !== "object") continue;
        const host = raw as Partial<GameHost>;
        if (
          typeof host.id !== "string" ||
          typeof host.url !== "string" ||
          !Array.isArray(host.packages) ||
          typeof host.capacity !== "number"
        ) {
          continue;
        }
        if (
          !host.packages.includes("*") &&
          !host.packages.includes(packageId)
        ) {
          continue;
        }
        const offer = offerById.get(host.id);
        hosts.push({
          id: host.id,
          name: typeof host.name === "string" ? host.name : host.id,
          region: typeof host.region === "string" ? host.region : "",
          url: host.url,
          kind: host.kind === "first-party" ? "first-party" : "community",
          packages: host.packages,
          capacity: host.capacity,
          online: host.online === true,
          activeMatches:
            typeof host.activeMatches === "number" ? host.activeMatches : 0,
          ...(typeof host.lastSeen === "number"
            ? { lastSeen: host.lastSeen }
            : {}),
          ...(host.isolation === "docker"
            ? { isolation: "docker" as const }
            : {}),
          offerSigned: offer !== undefined && offer.url === host.url,
          ...(offer && offer.url === host.url ? { offerAt: offer.at } : {}),
        });
      }
      return hosts.sort(
        (a, b) =>
          Number(b.online) - Number(a.online) ||
          Number(b.kind === "first-party") - Number(a.kind === "first-party") ||
          a.activeMatches - b.activeMatches ||
          a.id.localeCompare(b.id),
      );
    },
  });
}
