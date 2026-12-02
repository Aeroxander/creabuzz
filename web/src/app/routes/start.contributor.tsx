import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

import {
  type ContributorStep,
  STEP_KEYS,
} from "@/features/start/lib/contributor-step-keys";

interface ContributorStartSearch {
  /** A Projects-board project to start from (D84): its id. */
  project?: string;
  /** And the founder who posted it. */
  author?: string;
  /** The step of the form, so a reload, a link and the browser's Back all land on the same one; none is the first. */
  step?: ContributorStep;
}

export const Route = createFileRoute("/start/contributor")({
  validateSearch: (
    search: Record<string, unknown>,
  ): ContributorStartSearch => ({
    project: typeof search.project === "string" ? search.project : undefined,
    author: typeof search.author === "string" ? search.author : undefined,
    step: STEP_KEYS.find((key) => key === search.step),
  }),
  component: lazyRouteComponent(
    () => import("@/features/start/ui/ContributorStartPage"),
    "ContributorStartPage",
  ),
});
