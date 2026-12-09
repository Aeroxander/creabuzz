import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

interface StartSearch {
  /** A Projects-board project to start from (D84): its id. Its name and sentence fill the form, and it keeps its id. */
  project?: string;
  /** And the founder who posted it. */
  author?: string;
}

export const Route = createFileRoute("/start")({
  validateSearch: (search: Record<string, unknown>): StartSearch => ({
    project: typeof search.project === "string" ? search.project : undefined,
    author: typeof search.author === "string" ? search.author : undefined,
  }),
  component: lazyRouteComponent(
    () => import("@/features/start/ui/StartPage"),
    "StartPage",
  ),
});
