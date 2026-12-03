import { createFileRoute } from "@tanstack/react-router";
import { RoomsListPage } from "@/features/communities/ui/RoomsListPage";

export const Route = createFileRoute("/rooms")({
  component: RoomsListPage,
});
