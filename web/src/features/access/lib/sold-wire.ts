/**
 * The page's wiring of the key desk for what is sold (`sold-desk.ts`): the build's chain and key servers, the wallet this
 * browser shares with the page, and the person's library of locks in this browser's storage. Loaded only when a locked post
 * is shown to a build that sells (it brings the key-server crypto with it), never with the entry chunk.
 */

import { injectedWallet } from "@creaton/core/pot/send/injected-wallet.ts";

import { potNetwork } from "../../pot/lib/pot-network";
import { potRead } from "../../pot/lib/pot-read";
import { soldNetwork } from "./access-network";
import type { HeaderStorage } from "./header-library";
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

/** The key desk of what is sold on this page, or null when the build sells nothing or has no key servers. */
export function soldDesk(): SoldDesk | null {
  const network = soldNetwork();
  if (!network) return null;
  const wallet = injectedWallet(() => potNetwork());
  const sign = wallet.signMessage?.bind(wallet);
  return new SoldDesk({
    network: {
      chainId: network.chainId,
      access: [network.sales],
      sells: [network.sales],
      servers: network.servers,
    },
    access: network.sales,
    read: potRead(),
    account: () => wallet.connectedAddress(),
    ...(wallet.isAvailable() && sign ? { signMessage: sign } : {}),
    headers: headerStorageFor,
  });
}

/**
 * Whether `account` holds the lock of `plan`'s content `tail` (the raw number its key is asked for): in the library of this
 * browser or where the creator published it. The Buy button is shown only when it does, so nobody pays for what could never be
 * opened (design 4.4). False when the build sells nothing.
 */
export async function holdsLock(
  account: string,
  plan: string,
  tail: number,
): Promise<boolean> {
  const desk = soldDesk();
  return desk ? (await desk.lockOf(account, plan, tail)) !== null : false;
}
