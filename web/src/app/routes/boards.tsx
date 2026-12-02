import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

const BoardsPage = lazyRouteComponent(
  () => import("@/features/board/ui/BoardsPage"),
  "BoardsPage",
);

export const Route = createFileRoute("/boards")({
  component: BoardsPage,
});
