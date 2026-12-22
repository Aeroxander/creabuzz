import { lazy, Suspense, useState } from "react";
import { useRequireAccount } from "../../lib/use-require-account";
import type { Project } from "../project/project-record";

// The report sheet is only needed once someone starts a report.
const ReportSheet = lazy(() =>
  import("../room/RoomSheets").then((m) => ({ default: m.ReportSheet })),
);

/** Tell the people who run the server about a game's link. It reports the project record itself. */
export function ReportGame({ project }: { project: Project }) {
  const requireAccount = useRequireAccount();
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  return (
    <div className="flex">
      <button
        className="text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
        data-testid="game-report"
        onClick={() =>
          requireAccount(() => {
            setStarted(true);
            setOpen(true);
          })
        }
        type="button"
      >
        Report this game
      </button>
      {started ? (
        <Suspense fallback={null}>
          <ReportSheet
            onOpenChange={setOpen}
            post={open ? project.event : null}
            title="Report this game"
          />
        </Suspense>
      ) : null}
    </div>
  );
}
