import {
  CREATE_ACCOUNT,
  EXTENSION_SIGN_IN_LABEL,
} from "../../core/account/account-copy.ts";
import {
  mayCreateAccount,
  type PolicyState,
  policyRequirements,
} from "../../core/account/join-policy.ts";
import {
  clearPasskeySession,
  createPasskeyIdentity,
  hasPasskeyIdentity,
  signInPasskeyIdentity,
} from "../../core/account/passkey-identity.ts";
import {
  passkeyCreateProblem,
  passkeyUnlockProblem,
} from "../../core/account/passkey-problem.ts";
import { platformPasskeyAvailable } from "../../core/account/platform-passkey.ts";
import { recordSignUpTerms } from "../../core/account/policy-acceptance.ts";
import { offerRecoveryKey } from "../../core/account/recovery-offer.ts";
import { parseRecoveryKey } from "../../core/account/recovery-key.ts";
import { APP_NAME } from "../../core/brand.ts";
import {
  clearExtensionSignIn,
  EXTENSION_DID_NOT_SHARE,
  EXTENSION_NOT_AVAILABLE,
  extensionSignInActive,
  signInWithExtension,
} from "../../core/client/extension-identity.ts";
import {
  forgetIdentity,
  getOrCreateIdentity,
  hasNip07Provider,
  importIdentity,
  userPubkey,
} from "../../core/client/identity.ts";
import { communityHostName } from "../../core/client/relay-url.ts";
import { useNavigate } from "../../../compat/tanstack-router.tsx";
import { Fingerprint, Puzzle } from "lucide-react";
import { useEffect, useState } from "react";
import { announceAccountChange, useAccount } from "../../lib/account";
import { saveProfile } from "../../lib/profile-save";
import { Button } from "../../ui/button";
import { Field } from "../../ui/field";
import { useToast } from "../../ui/toast";
import { Mark } from "../../app/Mark";
import { PolicyBoxes } from "./PolicyBoxes";
import { useJoinPolicy } from "./use-join-policy";

/** Only a path inside this app is followed after signing up, never another site. */
export function safeNext(next: string | undefined): string {
  return next && /^\/(?!\/)/.test(next) ? next : "/";
}

/** The account's key is saved where the person agreed: one place that records it, for every way in. */
function recordTerms(policy: PolicyState) {
  recordSignUpTerms(policy, communityHostName());
}

/**
 * Making an account (or coming back to one). The same ways in as web/'s sign-up, with the same legal boxes: a passkey
 * (the green button when this device can make one), a key kept in this browser, the recovery key saved earlier, or an
 * account already kept in a browser extension (offered only when one is installed).
 */
export function SignUpPage({ next, mode }: { next?: string; mode?: "signin" }) {
  const navigate = useNavigate();
  const { state: policy, reload } = useJoinPolicy();
  const [signingIn, setSigningIn] = useState(mode === "signin");
  const { pubkey } = useAccount();
  const [extensionAvailable, setExtensionAvailable] = useState(() =>
    hasNip07Provider(),
  );
  useEffect(() => {
    // Extensions can be installed or enabled while the page is open. Re-check
    // when the tab is focused so the option appears without a reload.
    const check = () => setExtensionAvailable(hasNip07Provider());
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  const done = () => {
    announceAccountChange();
    void navigate({ to: safeNext(next) });
  };
  const signOut = () => {
    clearPasskeySession();
    forgetIdentity();
    announceAccountChange();
    setSigningIn(true);
  };
  const extensionSelected = extensionSignInActive();
  return (
    <main className="screen mx-auto flex min-h-dvh max-w-md flex-col gap-6">
      <div className="flex items-center gap-3 pt-2">
        <Mark size={36} />
        <span className="text-lg font-semibold tracking-tight">{APP_NAME}</span>
      </div>
      {pubkey ? (
        <section
          aria-label="Current account"
          className="plain flex flex-col gap-2 rounded-2xl p-3 text-sm"
          data-testid="welcome-current-account"
        >
          <p>
            Signed in as <span className="break-all font-mono">{pubkey}</span>
          </p>
          {extensionSelected && !extensionAvailable ? (
            <p
              className="text-danger"
              data-testid="welcome-extension-unavailable"
              role="status"
            >
              {EXTENSION_NOT_AVAILABLE}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button data-testid="welcome-continue" onClick={done} size="sm">
              Continue
            </Button>
            <Button
              data-testid="welcome-signout"
              onClick={signOut}
              size="sm"
              variant="secondary"
            >
              Sign out
            </Button>
          </div>
        </section>
      ) : null}
      {signingIn ? (
        <SignInView
          extensionAvailable={extensionAvailable}
          onBack={() => setSigningIn(false)}
          onDone={done}
          onRetryPolicy={reload}
          policy={policy}
        />
      ) : (
        <CreateView
          extensionAvailable={extensionAvailable}
          onDone={done}
          onNotNow={() => void navigate({ to: safeNext(next) })}
          onRetryPolicy={reload}
          onSignIn={() => setSigningIn(true)}
          policy={policy}
        />
      )}
    </main>
  );
}

function CreateView({
  policy,
  extensionAvailable,
  onRetryPolicy,
  onDone,
  onNotNow,
  onSignIn,
}: {
  policy: PolicyState;
  extensionAvailable: boolean;
  onRetryPolicy: () => void;
  onDone: () => void;
  onNotNow: () => void;
  onSignIn: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [ageOk, setAgeOk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [platform, setPlatform] = useState<boolean | null>(null);
  const [failedWay, setFailedWay] = useState<"passkey" | "plain" | null>(null);
  useEffect(() => {
    let live = true;
    void platformPasskeyAvailable().then((yes) => {
      if (live) setPlatform(yes);
    });
    return () => {
      live = false;
    };
  }, []);
  const allowed = mayCreateAccount(policy, { agreement: agreed, age: ageOk });
  const ready = name.trim().length > 0 && allowed && !saving;
  // The way more likely to work gets the green: a passkey when this device can make one, unless it just failed.
  const passkeyLeads =
    failedWay !== null ? failedWay === "plain" : platform === true;
  const untickedBoxes =
    name.trim().length > 0 && policy.status === "ready" && !allowed;

  const saveName = async (pubkey: string) => {
    try {
      await saveProfile(pubkey, { name });
    } catch {
      toast(
        "Your account is ready. Your name was not saved yet: add it again on You.",
      );
    }
  };

  const createPlain = async () => {
    if (!ready) return;
    setSaving(true);
    setProblem(null);
    setFailedWay(null);
    let pubkey: string;
    try {
      getOrCreateIdentity();
      // Creating or using the browser key switches away from any chosen
      // extension; otherwise its override would keep winning.
      clearExtensionSignIn();
      recordTerms(policy);
      // The account lives in this browser's site data only: offer the key that works everywhere while it is open,
      // exactly as the passkey path does (without it, clearing the site data loses the account for good).
      offerRecoveryKey({ account: userPubkey(), onClose: () => {} });
      announceAccountChange();
      pubkey = userPubkey();
    } catch {
      setFailedWay("plain");
      setProblem(
        `This browser could not save your account. Check that it allows site data, then try again.${platform === false ? "" : " Or create it with a passkey."}`,
      );
      setSaving(false);
      return;
    }
    await saveName(pubkey);
    onDone();
  };

  const createPasskey = async () => {
    if (!ready) return;
    setSaving(true);
    setProblem(null);
    setFailedWay(null);
    try {
      const { pubkey } = await createPasskeyIdentity(
        name.trim() || `${APP_NAME} user`,
      );
      recordTerms(policy);
      // A passkey signs in only in this browser: offer the key that works everywhere while it is unlocked.
      offerRecoveryKey({ account: pubkey, onClose: () => {} });
      announceAccountChange();
      await saveName(pubkey);
      onDone();
    } catch (error) {
      setFailedWay("passkey");
      setProblem(passkeyCreateProblem(error));
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="sign-up-title"
      className="flex flex-col gap-5"
      data-testid="onboarding-dialog"
    >
      <div>
        <h1 className="headline text-3xl" id="sign-up-title">
          {CREATE_ACCOUNT}
        </h1>
        <p className="mt-2 text-muted">
          Pick the name people will see. You can change it later.
        </p>
      </div>
      <Field
        autoComplete="nickname"
        data-testid="onboarding-name"
        label="Name"
        onChange={(e) => setName(e.target.value)}
        value={name}
      />
      <PolicyBoxes
        ageOk={ageOk}
        agreed={agreed}
        onAgeOk={setAgeOk}
        onAgreed={setAgreed}
        onRetry={onRetryPolicy}
        state={policy}
      />
      <div className="flex flex-col gap-3" data-testid="onboarding-actions">
        {untickedBoxes ? (
          <p className="text-sm text-muted" data-testid="onboarding-tick-hint">
            {policyRequirements(policy).age
              ? "Tick both boxes to continue."
              : "Tick the box to agree to the Terms of use."}
          </p>
        ) : null}
        {problem ? (
          <p
            className="text-sm text-danger"
            data-testid="onboarding-error"
            role="alert"
          >
            {problem}
          </p>
        ) : null}
        <Button
          block
          data-testid="onboarding-passkey"
          disabled={!ready}
          onClick={() => void createPasskey()}
          variant={passkeyLeads ? "primary" : "secondary"}
        >
          <Fingerprint aria-hidden="true" size={18} />
          Create with a passkey
        </Button>
        <p className="-mt-1 text-center text-xs text-muted">
          Sign in here with your fingerprint, face or device PIN. On another
          device you need your recovery key, which you can save next.
        </p>
        <Button
          block
          data-testid="onboarding-create"
          disabled={!ready}
          onClick={() => void createPlain()}
          variant={passkeyLeads ? "secondary" : "primary"}
        >
          Create without a passkey
        </Button>
        <p className="-mt-1 text-center text-xs text-muted">
          This account is kept in this browser only. If this browser's data is
          cleared, only your recovery key can bring it back — save it when it is
          offered.
        </p>
      </div>
      {extensionAvailable ? (
        <div
          className="plain rounded-2xl p-2"
          data-testid="onboarding-extension"
        >
          <ExtensionSignIn onDone={onDone} />
        </div>
      ) : null}
      <div className="plain flex items-center justify-between gap-2 rounded-2xl px-3 text-sm">
        <button
          className="link min-h-11 font-semibold"
          data-testid="onboarding-signin"
          onClick={onSignIn}
          type="button"
        >
          I already have an account
        </button>
        <button
          className="min-h-11 px-2 text-muted"
          onClick={onNotNow}
          type="button"
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/**
 * Signing back in: with the passkey this browser already holds, or with the recovery key saved earlier (the 64
 * characters this app shows, or a key from another app), or with a browser extension when one is installed.
 * Restoring an account is a sign-up too: the same boxes.
 */
function SignInView({
  extensionAvailable,
  policy,
  onRetryPolicy,
  onBack,
  onDone,
}: {
  extensionAvailable: boolean;
  policy: PolicyState;
  onRetryPolicy: () => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [ageOk, setAgeOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const allowed = mayCreateAccount(policy, { agreement: agreed, age: ageOk });
  const passkeyHere = hasPasskeyIdentity();
  const intro =
    passkeyHere && extensionAvailable
      ? "Use the passkey you made here, your browser extension, or paste the recovery key you saved."
      : passkeyHere
        ? "Use the passkey you made here, or paste the recovery key you saved."
        : extensionAvailable
          ? "Use your browser extension, or paste the recovery key you saved."
          : "Paste the recovery key you saved when you made your account.";

  const unlock = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await signInPasskeyIdentity();
      onDone();
    } catch (error) {
      setProblem(passkeyUnlockProblem(error));
      setBusy(false);
    }
  };

  const signIn = () => {
    if (!allowed) return;
    const hex = parseRecoveryKey(key);
    if (!hex) {
      setProblem(
        "That doesn't look like a recovery key. Paste the whole key you saved.",
      );
      return;
    }
    try {
      // The key was typed in, so this account's key is already saved somewhere.
      const account = importIdentity(hex);
      localStorage.setItem("buzz.identity.backedUp", account);
      recordTerms(policy);
      onDone();
    } catch {
      setProblem(
        "This browser could not save your account. Check that it allows site data, then try again.",
      );
    }
  };

  return (
    <section aria-labelledby="sign-in-title" className="flex flex-col gap-5">
      <div>
        <h1 className="headline text-3xl" id="sign-in-title">
          Sign in
        </h1>
        <p className="mt-2 text-muted">{intro}</p>
      </div>
      {passkeyHere ? (
        <Button
          block
          data-testid="signin-passkey"
          disabled={busy}
          onClick={() => void unlock()}
        >
          <Fingerprint aria-hidden="true" size={18} />
          Sign in with your passkey
        </Button>
      ) : null}
      {extensionAvailable ? (
        <ExtensionSignIn
          onDone={onDone}
          variant={passkeyHere ? "secondary" : "primary"}
        />
      ) : null}
      <form
        className="flex flex-col gap-5"
        data-testid="onboarding-signin-form"
        onSubmit={(event) => {
          event.preventDefault();
          signIn();
        }}
      >
        <Field
          autoComplete="off"
          className="num"
          data-testid="onboarding-signin-key"
          label="Recovery key"
          onChange={(e) => {
            setKey(e.target.value);
            setProblem(null);
          }}
          spellCheck={false}
          type="password"
          value={key}
        />
        <PolicyBoxes
          ageOk={ageOk}
          agreed={agreed}
          onAgeOk={setAgeOk}
          onAgreed={setAgreed}
          onRetry={onRetryPolicy}
          state={policy}
        />
        {problem ? (
          <p className="text-sm text-danger" role="alert">
            {problem}
          </p>
        ) : null}
        <Button
          block
          data-testid="onboarding-signin-submit"
          disabled={!allowed || key.trim().length === 0}
          type="submit"
          variant={passkeyHere || extensionAvailable ? "secondary" : "primary"}
        >
          Sign in
        </Button>
      </form>
      <button
        className="link min-h-11 self-start font-semibold"
        onClick={onBack}
        type="button"
      >
        Create an account
      </button>
    </section>
  );
}

/**
 * Sign in with an account kept in a browser extension. The extension owns the
 * key: nothing local is created or written, and the passkey session (if one
 * was open) is dropped so the previous way in leaves nothing behind.
 */
function ExtensionSignIn({
  onDone,
  variant = "secondary",
}: {
  onDone: () => void;
  variant?: "primary" | "secondary";
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await signInWithExtension();
      clearPasskeySession();
      onDone();
    } catch (error) {
      setProblem(extensionSignInProblem(error));
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        block
        data-testid="signin-extension"
        disabled={busy}
        onClick={() => void start()}
        variant={variant}
      >
        <Puzzle aria-hidden="true" size={18} />
        {busy
          ? "Waiting for your browser extension…"
          : EXTENSION_SIGN_IN_LABEL}
      </Button>
      {problem ? (
        <p
          className="text-sm text-danger"
          data-testid="signin-extension-error"
          role="alert"
        >
          {problem}
        </p>
      ) : null}
    </>
  );
}

/** Extension sign-in errors already carry plain user-facing copy. */
function extensionSignInProblem(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return EXTENSION_DID_NOT_SHARE;
}
