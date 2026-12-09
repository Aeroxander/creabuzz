/**
 * The overview of a project that has no sale and none of the old kit's Shares (an idea, or a project whose money is its
 * pot): what it is, in the founder's words, and what following it gives (said to visitors only: the team has no one to
 * follow it for). No tables of empty sale terms: there are none.
 */

import { Card } from "@/shared/ui/card";

import type { LaunchRecord } from "../models";

export function IdeaOverview({
  record,
  onTeam = false,
}: {
  record: LaunchRecord;
  /** The viewer is on the project's team: there is no one to follow it for, so no line says to. */
  onTeam?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4" data-testid="idea-overview">
      {record.longPitch ? (
        <Card className="p-4">
          <h2 className="text-sm font-bold">About</h2>
          <p className="mt-1 whitespace-pre-wrap text-sm">{record.longPitch}</p>
        </Card>
      ) : null}
      {onTeam ? null : (
        <Card className="p-4">
          <h2 className="text-sm font-bold">A project in the open</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {/* A chat is only promised where the project has one. */}
            {record.chat.supporters
              ? "Follow it to get its updates and join the supporters chat."
              : "Follow it to get its updates."}
          </p>
        </Card>
      )}
    </div>
  );
}
