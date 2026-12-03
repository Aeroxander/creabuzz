/**
 * Passkey ceremony prototype (wave 4): one registration ceremony, both
 * identity roots — the PRF-derived Nostr key (page memory only) and the
 * passkey's own secp256r1 key as the future smart-wallet (ZeroDev Kernel)
 * owner. Register → reload → unlock exercises the real `navigator.credentials`
 * surface; `/identity-demo` mounts it for that (and for manual Touch ID runs).
 */

import { useState } from "react";
import { Fingerprint, KeyRound, Lock } from "lucide-react";

import { explainPasskeyError, type PasskeyIdentity } from "../lib/passkey";
import {
  exportPasskeyNsec,
  hasPasskeyIdentity,
  isPasskeyActive,
  passkeyIdentity,
  passkeyMode,
  passkeyStoredPubkey,
  removePasskeyIdentity,
  setupPasskey,
  signInPasskeyIdentity,
} from "../lib/passkey-identity";
import { Chip } from "@/shared/ui/chip";
import { TechnicalDetails } from "@/shared/ui/technical-details";
import { UserOpDemoCard } from "./UserOpDemoCard";

type Busy = "create" | "unlock" | null;

/** How the passkey is used, in words a person can act on; the raw mode name stays in Technical details. */
const MODE_WORDS = {
  prf: "Asks each time you post or vote",
  unlock: "Unlocked until you close this tab",
} as const;

function webAuthnAvailable(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.credentials?.create) &&
    (typeof globalThis.isSecureContext !== "boolean" ||
      globalThis.isSecureContext)
  );
}

function RootsTable({ identity }: { identity: PasskeyIdentity }) {
  return (
    <div className="mt-3 space-y-3 text-left">
      <dl className="space-y-2">
        <div>
          <dt className="text-xs text-black/60 dark:text-muted-foreground">
            Account key
          </dt>
          <dd
            className="font-mono text-2xs break-all text-black/80 dark:text-white/80"
            data-testid="passkey-nostr-pubkey"
          >
            {identity.nostr.pubkeyHex}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-black/60 dark:text-muted-foreground">
            Wallet key
          </dt>
          <dd
            className="font-mono text-2xs break-all text-black/80 dark:text-white/80"
            data-testid="passkey-r1-key"
          >
            {identity.evmOwner.r1UncompressedHex}
          </dd>
        </div>
        {identity.evmOwner.addressPreview ? (
          <div>
            <dt className="text-xs text-black/60 dark:text-muted-foreground">
              Wallet address (preview)
            </dt>
            <dd
              className="font-mono text-2xs break-all text-black/80 dark:text-white/80"
              data-testid="passkey-r1-address"
            >
              {identity.evmOwner.addressPreview}
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export function PasskeyCeremonyPage() {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [copied, setCopied] = useState(false);
  const [envOk] = useState(webAuthnAvailable);

  const registered = hasPasskeyIdentity();
  const identity = passkeyIdentity();
  const active = isPasskeyActive();
  const mode = passkeyMode();

  const run = async (
    which: Exclude<Busy, null>,
    fn: () => Promise<unknown>,
  ) => {
    setBusy(which);
    setError(null);
    setCopied(false);
    try {
      await fn();
      setRefresh((n) => n + 1);
      setBusy(null);
    } catch (e) {
      setError(explainPasskeyError(e));
      setBusy(null);
    }
  };

  const missingOwnerRoot = registered && !identity;

  return (
    <div className="flex min-h-full flex-col items-center justify-center p-4 pt-20">
      <div
        className="w-full max-w-lg rounded-3xl bg-background p-6 shadow-2xl"
        data-testid="passkey-ceremony"
        data-refresh={refresh}
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/5 dark:bg-white/10">
          <Fingerprint
            className="h-6 w-6 text-black/60 dark:text-muted-foreground"
            aria-hidden="true"
          />
        </div>
        <h1 className="mt-3 text-center text-lg font-semibold tracking-tight text-black dark:text-white">
          {busy ? "Waiting for your passkey…" : "Passkey identity"}
        </h1>
        <p className="mt-1 text-center text-sm text-muted-foreground">
          Your passkey makes your account key and your wallet key. Nothing
          secret is stored on this browser.
        </p>
        <div className="mt-1 text-center">
          <TechnicalDetails detail="Account key: derived here in page memory from the passkey's PRF output. Nostr identity (npub, hex). Wallet key: the passkey's own secp256r1 key, the owner of the future smart wallet; the Kernel account address is assigned on deployment. Mode prf derives the key from the passkey on each use; mode unlock keeps it in this tab until you close it." />
        </div>

        {envOk ? null : (
          <div
            className="mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
            role="alert"
            data-testid="passkey-env-warning"
          >
            <p>
              Passkeys need a secure connection. Open this page over https, or
              on http://localhost in development. This browser has neither, so
              passkey setup can&apos;t run here.
            </p>
            <TechnicalDetails
              className="mt-1 text-amber-700 dark:text-amber-300"
              detail="The WebAuthn API is missing, or the page is not in a secure context."
            />
          </div>
        )}

        <div className="mt-4 space-y-2">
          {!registered ? (
            <button
              type="button"
              onClick={() =>
                void run("create", () => setupPasskey("Creaton user"))
              }
              disabled={!envOk || busy !== null}
              aria-busy={busy === "create"}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-black"
              data-testid="passkey-create"
            >
              <Fingerprint className="h-4 w-4" aria-hidden="true" />
              {busy === "create"
                ? "Waiting for your passkey…"
                : "Create passkey"}
            </button>
          ) : null}

          {registered && !active ? (
            <button
              type="button"
              onClick={() => void run("unlock", () => signInPasskeyIdentity())}
              disabled={!envOk || busy !== null}
              aria-busy={busy === "unlock"}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-black"
              data-testid="passkey-signin"
            >
              <Fingerprint className="h-4 w-4" aria-hidden="true" />
              {busy === "unlock"
                ? "Waiting for your passkey…"
                : "Continue with your passkey"}
            </button>
          ) : null}
        </div>

        {error ? (
          <p
            className="mt-3 text-xs text-red-600 dark:text-red-400"
            role="alert"
            data-testid="passkey-error"
          >
            {error}
          </p>
        ) : null}

        {registered ? (
          <div className="mt-4 border-t border-black/10 pt-3 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-2">
              <Chip icon={Fingerprint} tone="success">
                Saved on this browser
              </Chip>
              {mode ? (
                <Chip data-testid="passkey-mode">{MODE_WORDS[mode]}</Chip>
              ) : null}
              <Chip icon={active ? KeyRound : Lock}>
                {active ? "Account key in memory" : "Locked until you unlock"}
              </Chip>
            </div>

            {missingOwnerRoot ? (
              <p
                className="mt-2 text-xs text-amber-700 dark:text-amber-300"
                data-testid="passkey-r1-missing"
              >
                This passkey is from before wallet support. Create a new passkey
                to add the wallet key.
              </p>
            ) : identity ? (
              <RootsTable identity={identity} />
            ) : null}

            {active ? (
              <div className="mt-3 rounded-md bg-black/[0.03] p-3 text-xs text-black/70 dark:bg-white/5 dark:text-white/70">
                <p className="flex items-start gap-1.5">
                  <KeyRound
                    className="mt-0.5 h-3 w-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    Back up your account key now. It is the one-time, portable
                    recovery for this identity. Losing the passkey without this
                    backup loses the identity for good.
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const nsec = exportPasskeyNsec();
                    if (!nsec) return;
                    void navigator.clipboard?.writeText(nsec).then(() => {
                      setCopied(true);
                    });
                  }}
                  className="mt-2 rounded-full border border-input bg-background px-3 py-1 text-xs font-medium"
                  data-testid="passkey-backup"
                >
                  {copied ? "Copied" : "Copy backup"}
                </button>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => {
                removePasskeyIdentity();
                setError(null);
                setCopied(false);
                setRefresh((n) => n + 1);
              }}
              disabled={busy !== null}
              className="mt-3 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
              data-testid="passkey-remove"
            >
              Remove passkey from this browser
            </button>
          </div>
        ) : (
          <p className="mt-4 text-center text-xs text-black/60 dark:text-muted-foreground">
            After registering, back up your account key once. It is the only
            portable recovery for this identity.
          </p>
        )}

        {registered && !active ? (
          <p className="mt-2 text-center text-2xs text-black/50 dark:text-muted-foreground">
            Account key:{" "}
            <span className="font-mono">{passkeyStoredPubkey()}</span>
          </p>
        ) : null}

        {registered ? (
          <UserOpDemoCard disabled={!envOk || busy !== null} />
        ) : null}
      </div>
    </div>
  );
}
