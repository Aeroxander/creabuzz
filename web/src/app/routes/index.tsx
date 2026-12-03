import {
  createFileRoute,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";

type HomeTab = "everyone" | "following" | "updates";

const TABS: readonly HomeTab[] = ["everyone", "following", "updates"];

/** Older names for a tab, so links and bookmarks made before a rename still open it. */
const TAB_ALIASES: Readonly<Record<string, HomeTab>> = {
  // The projects' progress reports were called Projects before Discover listed the projects themselves.
  projects: "updates",
};

interface HomeSearch {
  /**
   * The timeline tab, kept in the address so Back from a board post returns to it. Left out, it is the one the
   * reader starts on: Everyone, the timeline of every post, or the tab a signed-in person last picked (`social/lib/home-tab.ts`).
   */
  tab?: HomeTab;
}

export const Route = createFileRoute("/")({
  // Boards was Home's third tab: an older link or bookmark to it opens the Boards page.
  beforeLoad: ({ location }) => {
    if (new URLSearchParams(location.searchStr).get("tab") === "boards")
      throw redirect({ to: "/boards", replace: true });
  },
  validateSearch: (search: Record<string, unknown>): HomeSearch => {
    const asked =
      typeof search.tab === "string"
        ? (TAB_ALIASES[search.tab] ?? search.tab)
        : undefined;
    const tab = TABS.find((t) => t === asked);
    return tab ? { tab } : {};
  },
  component: lazyRouteComponent(
    () => import("@/features/social/ui/SocialHomePage"),
    "SocialHomePage",
  ),
});
