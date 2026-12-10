/**
 * The passkey account as a sender: the person's own account, made from the passkey they signed in with, sending their
 * money steps with the network fee paid by the fee service. This file is the small part a client keeps in its first
 * download (availability, the choice of network, the list of contracts a send may go to); everything that sends, signs
 * or reads the chain is in `passkey-money-wallet.ts`, loaded only when a passkey send or read is made.
 *
 * It reads no build settings: each client passes its own (`PasskeySettings`, null when the build did not set them), its
 * own passkey (`PasskeyProbe`) and the contracts it knows (`knownTargets`). The phone app and the web app share it.
 */
import {
  type MoneyWallet,
  type SenderAvailability,
  type SenderCapabilities,
  WalletStepError,
} from "../pot/send/wallet-types.ts";

/**
 * What the person running the site set: the network, where to read it, the bundler and fee service to send through,
 * and, when the account is not the default kind, its own settings.
 */
export interface PasskeySettings {
  chainId: number;
  rpcUrl: string;
  bundlerUrl: string;
  /** Where the fee is asked for; the bundler's address when unset. */
  sponsorUrl?: string;
  /** The account's validator, factory, implementation and salt, when not the defaults the phone app uses. */
  account?: {
    validationId?: string;
    factory?: string;
    implementation?: string;
    salt?: string;
  };
}

/** What the passkey in this browser says about itself, read without a prompt. */
export interface PasskeyProbe {
  credentialId(): string | null;
  /** The passkey's public key (uncompressed P-256 hex) that fixes the account, or null for an older passkey without one. */
  ownerKey(): string | null;
}

/** The sending part, loaded on first use. */
export interface PasskeyImpl {
  connectedAddress(): Promise<string | null>;
  getAddress(): Promise<string>;
  sendCalls: MoneyWallet["sendCalls"];
  readCall: MoneyWallet["readCall"];
  blockNumber: MoneyWallet["blockNumber"];
  /** The time of a block: optional, so a test double without it still stands in; the wallet then says the read failed. */
  blockTime?: NonNullable<MoneyWallet["blockTime"]>;
  /** Signs the wallet link that names the person's account: optional, so a test double without it still stands in. */
  signTypedData?: MoneyWallet["signTypedData"];
  chainId: MoneyWallet["chainId"];
  getLogs: MoneyWallet["getLogs"];
  outcomeOf: MoneyWallet["outcomeOf"];
}

/** Everything a test may replace. */
export interface PasskeyDeps {
  /** What the passkey in this browser says about itself (each client reads its own passkey). */
  probe: PasskeyProbe;
  /** Where the sending part comes from (default: `passkey-money-wallet.ts`, loaded on first use). */
  load?: (
    settings: PasskeySettings,
    probe: PasskeyProbe,
  ) => Promise<PasskeyImpl>;
  /** The contracts a send may go to, lower-case; a call to any other is refused before the passkey is asked. */
  knownTargets: () => ReadonlySet<string>;
}

const CAPABILITIES: SenderCapabilities = {
  // Only the link to the person's own account (a smart account's signature the network checks), never another message.
  signsMessages: true,
  atomicBatch: true,
  feeSponsored: true,
};

/**
 * The passkey sender. `settings` null means the build did not set it up. Never throws from construction; every async
 * method loads the sending part first, so this file stays small.
 */
export function createPasskeySender(
  settings: PasskeySettings | null,
  deps: PasskeyDeps,
): MoneyWallet {
  const probe = deps.probe;
  let loaded: Promise<PasskeyImpl> | undefined;

  const availability = (): SenderAvailability => {
    if (!settings) return { ok: false, reason: "not-set-up" };
    if (!probe.credentialId() || !probe.ownerKey())
      return { ok: false, reason: "no-passkey" };
    return { ok: true };
  };

  const impl = (): Promise<PasskeyImpl> => {
    const now = availability();
    if (!now.ok || !settings) {
      return Promise.reject(
        new WalletStepError(now.ok ? "not-set-up" : now.reason, 0),
      );
    }
    loaded ??= (
      deps.load ??
      (async (s, p) =>
        (await import("./passkey-money-wallet.ts")).createPasskeyImpl(s, p))
    )(settings, probe).catch((error: unknown) => {
      // A chunk that failed to load is not a decision: the next try loads again.
      loaded = undefined;
      throw error;
    });
    return loaded;
  };

  const need = async <T>(use: (i: PasskeyImpl) => Promise<T>): Promise<T> =>
    use(await impl());

  return {
    kind: "passkey",
    availability,
    capabilities: CAPABILITIES,
    isAvailable: () => availability().ok,
    connectedAddress: async () => {
      // No prompt and no failure: a phone that cannot read its account yet shows none. The one thing that is told, not hidden:
      // a node whose address for the account is not the one worked out here (the impl throws it, nothing else).
      if (!availability().ok) return null;
      try {
        return await need((i) => i.connectedAddress());
      } catch (error) {
        if (
          error instanceof WalletStepError &&
          error.reason === "account-mismatch"
        )
          throw error;
        return null;
      }
    },
    getAddress: () => need((i) => i.getAddress()),
    sendCalls: async (calls, chainId, options) => {
      const now = availability();
      if (!now.ok) throw new WalletStepError(now.reason, 0);
      if (chainId !== settings?.chainId)
        throw new WalletStepError("wrong-network", 0);
      // Before anything is built or the passkey asked: a call to a contract this client never read is not signed.
      const known = deps.knownTargets();
      for (const call of calls)
        if (!known.has(call.to.toLowerCase()))
          throw new WalletStepError("not-known", 0);
      return need((i) => i.sendCalls(calls, chainId, options));
    },
    readCall: (to, data) => need((i) => i.readCall(to, data)),
    blockNumber: () => need((i) => i.blockNumber()),
    blockTime: (block) =>
      need((i) =>
        i.blockTime
          ? i.blockTime(block)
          : Promise.reject(
              new Error("This account cannot say a block's time."),
            ),
      ),
    chainId: () => need((i) => i.chainId()),
    getLogs: (filter) => need((i) => i.getLogs(filter)),
    signTypedData: (from, typed) =>
      need((i) =>
        i.signTypedData
          ? i.signTypedData(from, typed)
          : Promise.reject(
              new Error("This account cannot sign the link to your account."),
            ),
      ),
    ensureChain: async (chainId) => {
      if (!settings || chainId !== settings.chainId)
        throw new WalletStepError("wrong-network", 0);
    },
    outcomeOf: (sent) => need((i) => i.outcomeOf(sent)),
  };
}
