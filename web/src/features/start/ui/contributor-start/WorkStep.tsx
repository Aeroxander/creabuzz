import type { PitchStart } from "../../lib/from-pitch";
import type { StepIssue } from "../../lib/contributor-steps";
import { FirstProjectsField } from "../FirstProjectsField";
import type { StepProps } from "./types";

/**
 * The first work areas. A team brought over from the Projects board arrives as one area per role, said in one line above
 * them; roles that did not fit are named there too, since they can only be added once the project exists.
 */
export function WorkStep({
  draft,
  patch,
  errorFor,
  issue,
  fromBoard,
}: StepProps & {
  /** What is wrong with this step, once Next has been pressed; null before. */
  issue: StepIssue | null;
  fromBoard: PitchStart | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      {fromBoard ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="contributor-from-board"
        >
          From the Projects board: each role became a work area.
          {fromBoard.leftOut.length > 0 ? (
            <span data-testid="contributor-from-board-left-out">
              {" "}
              {fromBoard.leftOut.join(", ")} can be added after the project
              exists.
            </span>
          ) : null}
        </p>
      ) : null}
      <FirstProjectsField
        cap={draft.projectCap}
        onChange={(projects) => patch({ projects })}
        problem={errorFor("projects")}
        problemIndex={issue?.field === "projects" ? issue.index : null}
        problemPart={issue?.field === "projects" ? issue.part : null}
        projects={draft.projects}
      />
    </div>
  );
}
