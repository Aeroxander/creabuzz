import { relayFailureOutcome } from "@creaton/core/client/relay-failure.ts";
import { useAccount } from "../../lib/account";
import { Button } from "../../ui/button";
import { UnlockPress } from "./UnlockPress";

/**
 * The one press under a failed read. A read the server refused because nobody is signed in is, for a passkey account
 * after a reload, a locked passkey: Try again would fail the same way, so the press is Unlock, and the read is repeated
 * once it opens. Everything else keeps Try again.
 */
export function RetryAction({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const { locked } = useAccount();
  if (locked && relayFailureOutcome(error) === "auth-required") {
    return <UnlockPress onUnlocked={onRetry} testId="read-unlock" />;
  }
  return (
    <Button onClick={onRetry} variant="secondary">
      Try again
    </Button>
  );
}
