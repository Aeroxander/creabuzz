// The sender shape and the browser-wallet sender moved to `@creaton/core/pot/send/` so the web app and this app share one
// copy; this shim keeps the old imports compiling. What stays here is this app's default: the wallet is offered the network
// this build is for (`potNetwork`).
import {
  browserProvider,
  injectedWallet as coreInjectedWallet,
} from "@creaton/core/pot/send/injected-wallet.ts";
import type { PotNetwork } from "@creaton/core/pot/network.ts";
import type {
  Eip1193Provider,
  MoneyWallet,
} from "@creaton/core/pot/send/wallet-types.ts";
import { potNetwork } from "../../lib/pot-network";

export * from "@creaton/core/pot/send/wallet-types.ts";

/** The wallet in this browser as a sender, on the network this build is for unless a test gives another. */
export function injectedWallet(
  provider: Eip1193Provider | undefined = browserProvider(),
  timing: { polls?: number; pollMs?: number } = {},
  network: () => PotNetwork | null = potNetwork,
): MoneyWallet {
  return coreInjectedWallet(network, provider, timing);
}
