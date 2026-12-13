/**
 * The key servers a video for sale is locked to: each one the build names is asked who it is (`GET /v1/service`), and its
 * answer must prove it holds the secret behind its public key (`verifyServiceInfo`) AND carry the id the build names for it. A
 * server that does not answer, answers with another id, or cannot prove itself stops the sale: a lock sealed to a key nobody
 * holds could never be opened, and nothing would be charged back.
 *
 * All the servers the build names must answer: the lock then names every one of them, and a buyer's build, which names the
 * same servers, finds at least as many as the threshold.
 *
 * Alias-free (the fetch is passed in): `sale-servers.test.mjs` drives it under `node --test`.
 */

import {
  type KeyServerKey,
  type ServiceInfo,
  verifyServiceInfo,
} from "@creaton/core/storage/seal-ibe.ts";
import { toHex } from "@creaton/core/storage/seal-math.ts";

import { SaleStop } from "./item-publish.ts";

/** A key server as the build names it: where it listens and its id (64 lower-case hex characters). */
export interface ServerSetting {
  url: string;
  id: string;
}

/** Reads one address as JSON; a failure of any kind throws. */
export type FetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;

/** How many of `n` servers must agree to open a lock: a majority (1 of 1, 2 of 2, 2 of 3, 3 of 4, 3 of 5). */
export function thresholdFor(n: number): number {
  if (!Number.isInteger(n) || n < 1)
    throw new RangeError("a lock needs at least one server");
  return Math.floor(n / 2) + 1;
}

function serviceInfoOf(value: unknown): ServiceInfo | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return typeof v.service_id === "string" &&
    typeof v.public_key === "string" &&
    typeof v.proof_of_possession === "string"
    ? {
        service_id: v.service_id,
        public_key: v.public_key,
        proof_of_possession: v.proof_of_possession,
      }
    : null;
}

/**
 * The verified public keys of `servers`, in the build's order. Throws `SaleStop("servers")` for a server that does not answer,
 * answers with something that is not its service info, proves nothing, or has another id than the build names.
 */
export async function verifiedServers(
  servers: readonly ServerSetting[],
  fetchJson: FetchJson,
  signal?: AbortSignal,
): Promise<KeyServerKey[]> {
  if (servers.length === 0) throw new SaleStop("servers");
  try {
    return await Promise.all(
      servers.map(async (server) => {
        const info = serviceInfoOf(
          await fetchJson(`${server.url}/v1/service`, signal),
        );
        const key = info ? verifyServiceInfo(info) : null;
        if (key === null || toHex(key.id) !== server.id.toLowerCase())
          throw new SaleStop("servers");
        return key;
      }),
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw error instanceof SaleStop ? error : new SaleStop("servers");
  }
}
