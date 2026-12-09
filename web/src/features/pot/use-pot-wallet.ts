/**
 * The sender of a person's pot steps on web, and what the page knows about it: the wallet in this browser (the shared
 * sender, `@creaton/core/pot/send/injected-wallet.ts`, with every guard it has), the account it shares with this page,
 * and whether it is on the project's network. Until web has passkey accounts for the pot, the browser wallet is the only
 * sender.
 *
 * What the wallet says is asked again when it says it changed (another account, another network), so the page follows a
 * switch made in the wallet without a reload.
 */

import { injectedWallet } from "@creaton/core/pot/send/injected-wallet.ts";
import type {
  Eip1193Provider,
  MoneyWallet,
} from "@creaton/core/pot/send/wallet-types.ts";
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { potNetwork } from "./lib/pot-network";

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

/** The sender, its account and network for the project on `chainId`, and the two presses that fix what is missing. */
export function usePotWallet(chainId: number) {
  const { wallet, provider } = useMemo(browserWallet, []);
  const queryClient = useQueryClient();
  const present = wallet.isAvailable();

  const address = useQuery({
    queryKey: [...WALLET_KEY, "address"],
    enabled: present,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => wallet.connectedAddress(),
  });
  const chain = useQuery({
    queryKey: [...WALLET_KEY, "chain"],
    enabled: present,
    staleTime: 5_000,
    retry: 1,
    queryFn: () => wallet.chainId(),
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
    mutationFn: () => wallet.getAddress(),
    onSuccess: (account) =>
      queryClient.setQueryData([...WALLET_KEY, "address"], account),
  });
  const switchNetwork = useMutation({
    mutationFn: () => wallet.ensureChain(chainId),
    // The wallet is asked which network it is on again: without this the page would go on saying "another network".
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: [...WALLET_KEY, "chain"] }),
  });

  return {
    wallet,
    present,
    address: address.data ?? null,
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
  };
}
