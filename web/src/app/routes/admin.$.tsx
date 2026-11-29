import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

// The dashboard's own pages (`/admin/reports/<id>`, `/admin/feedback`) are the same screen as `/admin`.
export const Route = createFileRoute("/admin/$")({
  component: lazyRouteComponent(
    () => import("@/features/moderation/ui/AdminDashboardPage"),
    "AdminDashboardPage",
  ),
});
