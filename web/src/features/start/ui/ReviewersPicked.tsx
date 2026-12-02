/**
 * Under the reviewers: what to do when nobody can be picked by name. A reviewer is chosen once, and changing the panel
 * later takes a vote, so the founder sees who each address is before the project is made, not after (the chips above
 * this say who each one is). Here only the two ways the list of people fails: it could not be read, or it is empty.
 */

import type { ReactNode } from "react";

import { usePeopleWithWallets } from "@/features/launchpad/use-people";
import { Button } from "@/shared/ui/button";

import { NO_LINKED_PEOPLE } from "../lib/contributor-start-copy";

export function ReviewersPicked({
  me,
  leave,
}: {
  /** The founder, who is never offered as a reviewer. */
  me: string | null;
  /** The way out of this setup, offered beside "nobody to pick": Shares are not needed to begin. */
  leave?: ReactNode;
}) {
  const people = usePeopleWithWallets();
  const others = (people.data ?? []).filter((person) => person.pubkey !== me);

  return (
    <div
      className="flex flex-col gap-2"
      data-testid="contributor-reviewers-people-status"
    >
      {people.isError ? (
        <div
          className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-300"
          data-testid="contributor-people-unread"
          role="alert"
        >
          <span>Names could not be read just now.</span>
          <Button
            data-testid="contributor-people-retry"
            onClick={() => void people.refetch()}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </div>
      ) : people.isSuccess && others.length === 0 ? (
        <div
          className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
          data-testid="contributor-people-none"
        >
          <span>{NO_LINKED_PEOPLE}</span>
          <Button
            data-testid="contributor-people-retry"
            onClick={() => void people.refetch()}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
          {leave}
        </div>
      ) : null}
    </div>
  );
}
