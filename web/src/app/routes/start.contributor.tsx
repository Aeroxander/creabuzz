import {
  createFileRoute,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";

import {
  type ContributorStep,
  STEP_KEYS,
} from "@/features/start/lib/contributor-step-keys";
import { startOffers } from "@/features/start/lib/start-offers";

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
  // A build that names a pot network starts no new project on the old kit: an old link or a typed address leads to Start,
  // where a project is made and then opened to backers from its own page.
  beforeLoad: () => {
    if (!startOffers().contributorStart)
      throw redirect({ to: "/start", replace: true });
  },
  component: lazyRouteComponent(
    () => import("@/features/start/ui/ContributorStartPage"),
    "ContributorStartPage",
  ),
});
