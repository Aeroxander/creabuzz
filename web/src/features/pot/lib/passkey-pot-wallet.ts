/**
 * The person's passkey account as the sender of their pot steps on web: the shared passkey sender
 * (`@creaton/core/aa/passkey-money-sender.ts`, the phone app's), built from web's own passkey account keys and the fee
 * service web already uses for passkey accounts (ZeroDev, from the build's `VITE_ZERODEV_*` settings). One passkey prompt
 * for all the calls of a step, and the network fee is paid for the person.
 *
 * Reads go through the build's node for the pot's network (`potRpcUrl`), never a node the person saved, as every other
 * pot read on web does. A call to a contract this page never read is refused before the passkey is asked: the contracts
 * the project's record names (`recordTargets`, remembered where a record is read) and the build's own Launcher and dollar.
 *
 * Alias-free on purpose: `passkey-pot-wallet.test.mjs` drives it under `node --test`.
 */

import {
  createPasskeySender,
  type PasskeyDeps,
  type PasskeySettings,
} from "@creaton/core/aa/passkey-money-sender.ts";
import { type ZerodevConfig, zerodevRpcUrl } from "@creaton/core/aa/zerodev.ts";
import { readHolding } from "@creaton/core/pot/holding/holding-read.ts";
import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import type { PotNetwork } from "@creaton/core/pot/network.ts";
import type { ReadCall } from "@creaton/core/pot/pot-reads.ts";
import {
  knownSendTargets,
  rememberSendTargets,
} from "@creaton/core/pot/send/send-targets.ts";
import type { MoneyWallet } from "@creaton/core/pot/send/wallet-types.ts";

/** A passkey account's public details: which passkey to ask, and the public key that fixes the account. */
export interface PasskeyKeys {
  credentialId: string;
  /** Uncompressed P-256 public key, hex (`04 ‖ x ‖ y`). */
  publicKey: string;
}

/** Where a passkey account stands for the pot on this build. */
export type PasskeyPotPlace =
  /** The site offers no passkey accounts, or the build has no pot network or node: the browser wallet is the sender. */
  | { kind: "none" }
  /** The site's passkey accounts live on another network than the pot's: nothing can be sent from one here. */
  | { kind: "other-network" }
  | { kind: "ok"; settings: PasskeySettings };

/** The settings a passkey account sends pot steps with on this build, or why there are none. */
export function passkeyPotPlace(input: {
  /** The site's passkey account set-up (`zerodevConfigFromEnv()`). */
  zerodev: ZerodevConfig;
  network: PotNetwork | null;
  /** The node for the pot's network (`potRpcUrl()`). */
  rpcUrl: string | null;
}): PasskeyPotPlace {
  const { zerodev, network, rpcUrl } = input;
  const chainId = zerodev.chainId;
  if (
    chainId === undefined ||
    !Number.isSafeInteger(chainId) ||
    chainId <= 0 ||
    !network ||
    !rpcUrl
  )
    return { kind: "none" };
  let bundlerUrl: string;
  try {
    bundlerUrl = zerodevRpcUrl(zerodev);
  } catch {
    // Neither a fee service address nor a project: the site offers no passkey accounts.
    return { kind: "none" };
  }
  if (chainId !== network.chainId) return { kind: "other-network" };
  return {
    kind: "ok",
    settings: {
      chainId,
      rpcUrl,
      bundlerUrl,
      ...(zerodev.sponsorUrl ? { sponsorUrl: zerodev.sponsorUrl } : {}),
    },
  };
}

/** What `recordTargets` needs of a project's record. */
interface TargetsRecord {
  contracts?: Record<string, unknown> | null;
}

/**
 * The contracts a project's record names that a pot step may go to: its Treasury, its two Share tokens, the Vester, the
 * dollar, the Pair and the holder pause, whichever are addresses.
 */
export function recordTargets(numbers: TargetsRecord): string[] {
  const c = numbers.contracts ?? {};
  return ["treasury", "shares", "team", "vester", "dollar", "pair", "pause"]
    .map((name) => c[name])
    .filter(
      (value): value is string =>
        typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value),
    );
}

/** The build's own contracts a pot step may go to: its Launcher (opening a pot) and its dollar (play dollars). */
export function builtTargets(network: PotNetwork): string[] {
  return [network.launcher, ...(network.dollar ? [network.dollar] : [])];
}

/**
 * The passkey sender for the pot, for the account `keys` fix. `deps` is for a test: the sending part and the list of
 * contracts. Never throws from construction; nothing is loaded until a read or a send.
 */
export function passkeyPotWallet(
  settings: PasskeySettings,
  keys: PasskeyKeys,
  network: PotNetwork,
  deps: Partial<PasskeyDeps> = {},
): MoneyWallet {
  return createPasskeySender(settings, {
    ...deps,
    probe: {
      credentialId: () => keys.credentialId,
      ownerKey: () => keys.publicKey,
    },
    knownTargets:
      deps.knownTargets ?? (() => knownSendTargets(builtTargets(network))),
  });
}

/**
 * What `account` holds in a project (the shared read), with the project's contracts, and the holder pause the read finds,
 * remembered as places a passkey step may go: every Take out goes through this read, whether the page came from the
 * project's own record or from a list of them.
 */
export async function readHeld(
  read: ReadCall,
  target: MoneyTarget,
  account: string,
): ReturnType<typeof readHolding> {
  rememberSendTargets([
    target.treasury,
    target.shares,
    target.team,
    target.vester,
    target.dollar,
    target.pauseHint,
  ]);
  const holding = await readHolding(read, target, account);
  rememberSendTargets([holding.gate]);
  return holding;
}
