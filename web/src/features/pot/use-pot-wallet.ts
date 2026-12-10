/**
 * The sender of a person's pot steps on web, and what the page knows about it. Which account acts is web's acting-account
 * choice (`launchpad/lib/acting-account.ts`: what was chosen here, else a passkey account, else the wallet):
 *
 * - the wallet in this browser (the shared sender, `@creaton/core/pot/send/injected-wallet.ts`, with every guard it has),
 *   the account it shares with this page, and whether it is on the project's network;
 * - the person's passkey account (`lib/passkey-pot-wallet.ts`), with the keys this browser holds for it (its passkey
 *   sign-in, else what it kept for this person), when the site offers passkey accounts and the pot's network is set: its
 *   address (worked out from the passkey and checked against the node), or why it has none.
 *
 * What the wallet says is asked again when it says it changed (another account, another network), so the page follows a
 * switch made in the wallet without a reload.
 */

import { zerodevConfigFromEnv } from "@creaton/core/aa/zerodev.ts";
import { injectedWallet } from "@creaton/core/pot/send/injected-wallet.ts";
import {
  type Eip1193Provider,
  isAccountMismatch,
  type MoneyWallet,
  WalletStepError,
} from "@creaton/core/pot/send/wallet-types.ts";
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import {
  rememberedPasskeyAccount,
  signInPasskeyKeys,
} from "@/features/identity/lib/passkey-account";
import { loadActingKind } from "@/features/launchpad/lib/acting-account";
import {
  setActingKind,
  subscribeKind,
} from "@/features/launchpad/use-acting-account";
import { existingUserPubkey } from "@/shared/lib/identity";

import {
  type PasskeyPotPlace,
  passkeyPotPlace,
  passkeyPotWallet,
} from "./lib/passkey-pot-wallet";
import type { PasskeyRead } from "./lib/pot-gate";
import { potSender } from "./lib/pot-sender";
import { potNetwork, potRpcUrl } from "./lib/pot-network";

/** Every query this file makes lives under this key. */
const WALLET_KEY = ["pot", "wallet"] as const;

/** Ask the wallet again which account and network it shows, for a wallet that changed without telling the page. */
export function rereadWallet(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: WALLET_KEY });
}

/** A provider that tells the page when the person changes account or network in it (most do). */
type Announcing = Eip1193Provider & {
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (
    event: string,
    listener: (...args: unknown[]) => void,
  ) => void;
};

/** The wallet in this browser, as it is when the page loads. */
function browserWallet(): { wallet: MoneyWallet; provider: Announcing | null } {
  const injected =
    typeof window === "undefined"
      ? undefined
      : (window as { ethereum?: unknown }).ethereum;
  const provider =
    injected && typeof (injected as Eip1193Provider).request === "function"
      ? (injected as Announcing)
      : null;
  return {
    // The network is read when a wallet needs to be told about it, so a wallet that has never heard of it is offered it.
    wallet: injectedWallet(() => potNetwork(), provider ?? undefined),
    provider,
  };
}

/** Where a passkey account stands for the pot on this build: read once, the build's settings do not change. */
function passkeyPlace(): PasskeyPotPlace {
  return passkeyPotPlace({
    zerodev: zerodevConfigFromEnv(),
    network: potNetwork(),
    rpcUrl: potRpcUrl(),
  });
}

/**
 * The sender, its account and network for the project on `chainId`, and the presses that fix what is missing: connect
 * and switch network for a wallet, Try again for a passkey account whose address could not be worked out, and the press
 * to the other account when this browser has both (`chooseSender`, the choice every pot page and the DAO pages follow).
 */
export function usePotWallet(chainId: number) {
  const { wallet: injected, provider } = useMemo(browserWallet, []);
  const place = useMemo(passkeyPlace, []);
  const queryClient = useQueryClient();
  const saved = useSyncExternalStore(subscribeKind, loadActingKind, () => null);
  const me = existingUserPubkey();
  const keys =
    signInPasskeyKeys() ?? (me ? rememberedPasskeyAccount(me) : null);
  const keysId = keys ? `${keys.credentialId}:${keys.publicKey}` : "";
  const walletPresent = injected.isAvailable();
  const sender = potSender({
    saved,
    hasKeys: keys !== null,
    place: place.kind,
    walletPresent,
  });
  const { kind } = sender;
  const network = potNetwork();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys are identified by keysId
  const passkey = useMemo(
    () =>
      keys && place.kind === "ok" && network
        ? passkeyPotWallet(place.settings, keys, network)
        : null,
    [keysId, place, network?.chainId],
  );
  const onPasskey = kind === "passkey";
  const wallet = onPasskey && passkey ? passkey : injected;
  const present = onPasskey || walletPresent;

  const address = useQuery({
    queryKey: [...WALLET_KEY, "address"],
    enabled: !onPasskey && walletPresent,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => injected.connectedAddress(),
  });
  const chain = useQuery({
    queryKey: [...WALLET_KEY, "chain"],
    enabled: !onPasskey && walletPresent,
    staleTime: 5_000,
    retry: 1,
    queryFn: () => injected.chainId(),
  });
  // The passkey account's address: null when it could not be worked out now (asked again by Try again), a refusal when
  // the node gives another address for it than its passkey makes.
  const passkeyAddress = useQuery({
    queryKey: [...WALLET_KEY, "passkey", keysId, chainId],
    enabled: onPasskey && passkey !== null,
    staleTime: 60_000,
    retry: false,
    queryFn: () =>
      passkey
        ? passkey.connectedAddress()
        : Promise.reject(new WalletStepError("not-set-up", 0)),
  });

  useEffect(() => {
    if (!provider?.on) return;
    const again = () => void rereadWallet(queryClient);
    provider.on("accountsChanged", again);
    provider.on("chainChanged", again);
    return () => {
      provider.removeListener?.("accountsChanged", again);
      provider.removeListener?.("chainChanged", again);
    };
  }, [provider, queryClient]);

  const connect = useMutation({
    mutationFn: () => injected.getAddress(),
    onSuccess: (account) =>
      queryClient.setQueryData([...WALLET_KEY, "address"], account),
  });
  const switchNetwork = useMutation({
    mutationFn: () => injected.ensureChain(chainId),
    // The wallet is asked which network it is on again: without this the page would go on saying "another network".
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [...WALLET_KEY, "chain"] }),
  });
  // The address is asked again while what the gate says stays as it is: the Try again press keeps its place.
  const retry = useMutation({
    mutationFn: async () => {
      const again = await passkeyAddress.refetch();
      if (again.error) throw again.error;
      if (!again.data) throw new WalletStepError("failed", 0);
    },
  });

  if (onPasskey) {
    const read: PasskeyRead =
      place.kind === "other-network"
        ? "other-network"
        : passkeyAddress.isPending
          ? "reading"
          : isAccountMismatch(passkeyAddress.error)
            ? "mismatch"
            : passkeyAddress.data
              ? "ok"
              : "unreadable";
    return {
      wallet,
      kind,
      present,
      address: passkeyAddress.data ?? null,
      passkey: read,
      // The passkey account's network is fixed by the site: a step is only ever sent on the pot's.
      onChain: true,
      connect,
      switchNetwork,
      retry,
      sender,
      walletPresent,
      chooseSender: setActingKind,
    };
  }
  return {
    wallet,
    kind,
    present,
    address: address.data ?? null,
    passkey: undefined,
    /**
     * True on the project's network, false on another, undefined while not known. A wallet that could not say which
     * network it is on counts as another: the press offered then (Switch network) asks it again, so the page is never
     * stuck on "checking".
     */
    onChain: chain.isError
      ? false
      : chain.data === undefined
        ? undefined
        : chain.data === chainId,
    connect,
    switchNetwork,
    retry,
    sender,
    walletPresent,
    chooseSender: setActingKind,
  };
}
