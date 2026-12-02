import type { ContributorDraft } from "../../lib/contributor-project";

/** What every step of the contributor form is given: the answers, how to change them, and what is wrong with one. */
export interface StepProps {
  draft: ContributorDraft;
  /** A text answer's change handler (the short name follows the name, a limit resizes the work areas, in the page). */
  set: (
    field: Exclude<keyof ContributorDraft, "projects" | "remixInvited">,
  ) => (value: string) => void;
  /** Change several answers at once. */
  patch: (patch: Partial<ContributorDraft>) => void;
  /** What is wrong with `field`, once the step's Next has been pressed; null before that or when nothing is. */
  errorFor: (field: keyof ContributorDraft) => string | null;
}
