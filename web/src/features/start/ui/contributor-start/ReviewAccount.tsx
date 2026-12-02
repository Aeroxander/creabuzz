import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { WalletStrip } from "@/features/launchpad/ui/account-widgets";
import { Button } from "@/shared/ui/button";

import { LOCKED_GATE_MESSAGE } from "../../lib/contributor-gate";
import type { IdeaHandoff } from "../../lib/from-idea";
import type { useContributorStart } from "../../use-contributor-start";
import { LeaveSharesSetup } from "../LeaveSharesSetup";
import { isHardStop } from "./GateBanner";
import { SignedOutPanel } from "./SignedOutPanel";

/** The id of the text that says why Start waits: the Start button's description. */
export const ACCOUNT_NOTE_ID = "contributor-account-note";

/**
 * Who starts the project, on the last step: one of the things that stand between the founder and Start, each with its own
 * way forward. Nobody signed in gets Sign up and Sign in; a locked passkey gets its unlock; no wallet gets the passkey or
 * wallet strip; a server that cannot start projects says so, with the way back. Nothing says "reload" or blames a wallet
 * for a missing network.
 */
export function ReviewAccount({
  start,
  project,
  kept,
  onUnlocked,
}: {
  start: ReturnType<typeof useContributorStart>;
  project: Pick<IdeaHandoff, "id" | "author"> | null;
  kept: boolean;
  onUnlocked: () => void;
}) {
  const { gate, wallet, me } = start;
  const hard = isHardStop(gate);
  const reason = gate.ok ? null : gate.reason;
  if (!gate.ok && me === null && reason === "sign-in")
    return <SignedOutPanel kept={kept} messageId={ACCOUNT_NOTE_ID} />;
  return (
    <div
      className="flex flex-col gap-3"
      data-testid="contributor-account-block"
      // Said by the gate line when there is one; else by the strip or the unlock, which are what Start waits on.
      id={
        reason === "wallet" || reason === "locked" ? ACCOUNT_NOTE_ID : undefined
      }
    >
      {me !== null && !hard ? (
        <WalletStrip testIdPrefix="contributor-account" wallet={wallet} />
      ) : null}
      {/* A locked passkey is said, with its unlock, whatever else stands in the way: the project is published under the
          founder's name, so this is checked before anything is sent, never found after the DAO is made. */}
      {start.locked ? (
        <SignRecovery
          message={LOCKED_GATE_MESSAGE}
          onUnlocked={onUnlocked}
          testId="contributor-unlock"
        />
      ) : null}
      {/* The account strip says what to do about the account; the gate says the rest. */}
      {gate.ok || reason === "wallet" || reason === "locked" ? null : (
        <div
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          data-testid="contributor-gate"
        >
          <span id={ACCOUNT_NOTE_ID}>{gate.message}</span>
          {hard ? (
            <LeaveSharesSetup
              project={project}
              testId="contributor-gate-leave"
            />
          ) : null}
          {reason === "projects-unreadable" ? (
            <Button
              data-testid="contributor-projects-retry"
              onClick={start.rereadProjects}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
