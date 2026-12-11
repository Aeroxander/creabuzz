import {
  createFileRoute,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";

import { liveTestOffered } from "../lib/build-gates";

export const Route = createFileRoute("/live-test")({
  // A test page for the first slice of live video, reached by its address and in no menu; the hosted build leads home.
  beforeLoad: () => {
    if (!liveTestOffered()) throw redirect({ to: "/", replace: true });
  },
  component: lazyRouteComponent(
    () => import("@/features/video/ui/LiveTestPage"),
    "LiveTestPage",
  ),
});
