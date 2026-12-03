import { CircleAlert } from "lucide-react";

import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import type { ContributorGate } from "../../lib/contributor-gate";
import type { IdeaHandoff } from "../../lib/from-idea";
import { LeaveSharesSetup } from "../LeaveSharesSetup";

/** The reasons nothing typed here can put right: the server or its network cannot start a project at all. */
const HARD_STOPS = new Set([
  "no-network",
  "mainnet",
  "unavailable",
  "no-currency",
]);

/** Whether the gate is one of those stops. */
export function isHardStop(gate: ContributorGate): boolean {
  return !gate.ok && HARD_STOPS.has(gate.reason);
}

/**
 * Said at the top of the steps when this server cannot start a contributor project, so nobody types five screens to
 * learn it. What is typed is kept, and the way out (back to Start, or to the project the setup came from) is right here.
 */
export function GateBanner({
  gate,
  project,
}: {
  gate: ContributorGate;
  project: Pick<IdeaHandoff, "id" | "author"> | null;
}) {
  if (gate.ok || !isHardStop(gate)) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-100"
      data-testid="contributor-gate-banner"
      role="note"
    >
      <Chip icon={CircleAlert} tone="danger">
        Can't start here
      </Chip>
      <MoreInfo label="Why?">{gate.message}</MoreInfo>
      <LeaveSharesSetup
        project={project}
        testId="contributor-gate-banner-leave"
      />
    </div>
  );
}
