/**
 * The page's wiring of the key desk for what is sold (`sold-desk.ts`): the build's chain and key servers, the wallet this
 * browser shares with the page, and the person's library of locks in this browser's storage. Loaded only when a locked post
 * is shown to a build that sells (it brings the key-server crypto with it), never with the entry chunk.
 */

import { injectedWallet } from "@creaton/core/pot/send/injected-wallet.ts";

import { potNetwork } from "../../pot/lib/pot-network";
import { potRead } from "../../pot/lib/pot-read";
import { serverFetchBytes } from "../../video/lib/server-video";
import { soldNetwork } from "./access-network";
import type { HeaderStorage } from "./header-library";
import { lockFetcher, lockPublished } from "./lock-source";
import { SoldDesk } from "./sold-desk";

const HEADERS_PREFIX = "creaton.access.headers.";

/** The browser's storage of one account's library of locks. */
export function headerStorageFor(account: string): HeaderStorage {
  const name = `${HEADERS_PREFIX}${account.toLowerCase()}`;
  return {
    read: () => {
      try {
        return window.localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    write: (value) => window.localStorage.setItem(name, value),
  };
}

/** Where the lock of a post is looked for besides the library: the community server the post's list is on, and that list's hash. */
export interface LockPlace {
  /** The server the post's files are on (the origin of the list's address). */
  host: string;
  /** The post's `video.list.hash`: the hash of the list file the player really opens. */
  list: string;
}

/**
 * The key desk of what is sold on this page, or null when the build sells nothing or has no key servers. With `place`, a lock
 * this device does not hold is looked for where the creator published it (`lock-source.ts`); without it only the library is
 * looked in.
 */
export function soldDesk(place?: LockPlace): SoldDesk | null {
  const network = soldNetwork();
  if (!network) return null;
  const wallet = injectedWallet(() => potNetwork());
  const sign = wallet.signMessage?.bind(wallet);
  const read = potRead();
  return new SoldDesk({
    network: {
      chainId: network.chainId,
      access: [network.sales],
      sells: [network.sales],
      servers: network.servers,
    },
    access: network.sales,
    read,
    account: () => wallet.connectedAddress(),
    ...(wallet.isAvailable() && sign ? { signMessage: sign } : {}),
    headers: headerStorageFor,
    ...(place
      ? {
          published: lockPublished({
            read,
            access: network.sales,
            chainId: network.chainId,
            serverIds: network.servers.map((s) => s.id),
            list: place.list,
            fetchLock: lockFetcher(place.host, serverFetchBytes()),
          }),
        }
      : {}),
  });
}

/** Whether a lock is on hand: yes, no (nothing found: no Buy), or the place that keeps it could not be reached (try again). */
export type LockHeld = "yes" | "no" | "unreachable";

/**
 * Whether `account` holds the lock of `plan`'s content `tail` (the raw number its key is asked for): in the library of this
 * browser, or published by the creator (found by the chain's hash on the community server `place` names, and checked for this
 * item and this post's list). The Buy button is shown only when it does, so nobody pays for what could never be opened
 * (design 4.4). `"no"` when the build sells nothing, and when the post gives no `place` and the library has nothing.
 */
export async function holdsLock(
  account: string,
  plan: string,
  tail: number,
  place?: LockPlace,
): Promise<LockHeld> {
  const desk = soldDesk(place);
  if (!desk) return "no";
  const found = await desk.lockOf(account, plan, tail);
  return found === "unreachable"
    ? "unreachable"
    : found === null
      ? "no"
      : "yes";
}
