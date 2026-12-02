/**
 * "Yes, I'll do it" on a task given to the person: one signed yes. The card then leaves To accept for In progress and
 * the page follows it with the keyboard. "No, not for me" asks for a reason, so it stays on the project's page, one
 * press away through the card's title.
 */

import { withReason } from "@/features/launchpad/lib/removals";
import { SendFailed } from "@/features/launchpad/ui/TaskParts";
import type { LaunchRecord } from "@/features/launchpad/models";
import { useTaskActions } from "@/features/launchpad/use-tasks";
import { Button } from "@/shared/ui/button";

import type { WorkCard } from "../lib/work-board";
import { useWork } from "./work-context";

export function AcceptButton({
  card,
  record,
}: {
  card: WorkCard;
  record: LaunchRecord;
}) {
  const work = useWork();
  const actions = useTaskActions(record);
  const reference = {
    id: card.taskId as string,
    helper: card.helper as string,
    madeBy: card.madeBy as string,
  };
  const say = () =>
    actions.accept.mutate(reference, {
      onSuccess: () => {
        work.announce("Moved to In progress");
        work.accepted(reference.id);
      },
    });
  return (
    <>
      <Button
        aria-label={`Yes, I'll do it: ${card.title}`}
        data-testid="work-accept"
        disabled={actions.accept.isPending}
        onClick={say}
        size="sm"
        type="button"
      >
        {actions.accept.isPending ? "Saving…" : "Yes, I'll do it"}
      </Button>
      {actions.accept.isError ? (
        <SendFailed onRetry={say} testId="work-accept-failed">
          {withReason("Your yes was not saved.", actions.accept.error)}
        </SendFailed>
      ) : null}
    </>
  );
}
