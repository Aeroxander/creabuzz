import {
  SIGN_IN_EVENT,
  SIGN_UP_EVENT,
} from "@/features/identity/lib/account-copy";
import { InviteOnlySignUpNotice } from "@/features/identity/ui/InviteOnlySignUpNotice";
import { Button } from "@/shared/ui/button";

/**
 * What the last step shows someone with no account yet: two buttons that open the account dialog, and the plain fact that
 * what they typed is kept. Starting is not done for them once the account exists (it asks their wallet or passkey to
 * confirm, so they press Start themselves). An invite-only server says so first, before they make an account it would
 * refuse.
 */
export function SignedOutPanel({
  messageId,
  kept,
}: {
  /** The id the Start button points at as its description. */
  messageId: string;
  /** Whether this browser is keeping the answers while they sign up. */
  kept: boolean;
}) {
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border p-4"
      data-testid="contributor-signed-out"
    >
      <InviteOnlySignUpNotice where="start" />
      <p className="text-sm font-semibold" id={messageId}>
        Make your account to start.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          className="max-sm:h-11"
          data-testid="contributor-sign-up"
          onClick={() => window.dispatchEvent(new Event(SIGN_UP_EVENT))}
          type="button"
        >
          Sign up
        </Button>
        <Button
          className="max-sm:h-11"
          data-testid="contributor-sign-in"
          onClick={() => window.dispatchEvent(new Event(SIGN_IN_EVENT))}
          type="button"
          variant="outline"
        >
          Sign in
        </Button>
      </div>
      {kept ? (
        <p className="text-xs text-muted-foreground">Your answers stay here.</p>
      ) : null}
    </div>
  );
}
