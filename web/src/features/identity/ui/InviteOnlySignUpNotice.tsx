import { Lock } from "lucide-react";

import { useCommunityAccess } from "@/features/communities/use-access";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

/**
 * Said before someone makes an account on an invite-only server without an invite link: the account would be made, and
 * then every page would refuse it. The invite page makes its own account, so this is never shown there. A server that
 * does not say who may join shows nothing; sign-up is not blocked either way.
 *
 * Shown on Start (`where="start"`) at the top of the form for someone with no account, and in the sign-up dialog
 * itself (`where="dialog"`). The dialog opens over Start, and the account is made in the dialog, so it always says it:
 * the warning is never left for a page underneath. Each copy has one chip, one "What this means", a short action line
 * and the sentence about what an account without an invite cannot do, all visible.
 */
export function InviteOnlySignUpNotice({
  where = "dialog",
}: {
  where?: "dialog" | "start";
} = {}) {
  const access = useCommunityAccess();
  if (access.data !== "invite_only") return null;
  const onStart = where === "start";
  return (
    <div
      className={`${onStart ? "" : "mt-3 "}space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-100`}
      data-testid={onStart ? "start-invite-only" : "onboarding-invite-only"}
      role="note"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Chip icon={Lock} tone="warning">
          Invite only
        </Chip>
        <MoreInfo label="What this means">
          <p>
            {onStart
              ? "This server is invite-only. To start a project here, open the invite link you were sent first: it makes your account and lets you in."
              : "This server is invite-only. Open the invite link you were sent: it makes your account and lets you in."}
          </p>
        </MoreInfo>
      </div>
      <p>Open your invite link first.</p>
      <p>
        {onStart
          ? "An account made without one can't read or post."
          : "An account made here without one can't read or post."}
      </p>
    </div>
  );
}
