/**
 * Rooms: the list of rooms on the server this browser is connected to, and the place "Rooms" in the side menu lands.
 *
 * Each row opens its room in the community shell. The header carries the count; with no room yet, the one action is
 * "New room", which opens the create dialog in the community shell.
 */

import { Link } from "@tanstack/react-router";
import { MessagesSquare, Plus } from "lucide-react";

import { useChannels } from "@/features/channels/use-channels";
import { countOf } from "@/shared/lib/count-of";
import { existingUserPubkey } from "@/shared/lib/identity";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { EmptyState } from "@/shared/ui/empty-state";
import { PageHeader } from "@/shared/ui/PageHeader";
import { QueryError } from "@/shared/ui/query-error";

/** The host this browser is connected to, as the community routes name it. */
function connectedHost(): string {
  try {
    return new URL(relayWsUrl()).host;
  } catch {
    return "";
  }
}

export function RoomsListPage() {
  const host = connectedHost();
  const channels = useChannels();
  const rooms = channels.channels.filter((room) => !room.direct);
  const counted = !channels.isLoading && !channels.isError;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8">
      <PageHeader
        action={
          counted && rooms.length > 0 ? (
            <Chip data-testid="rooms-count">
              {countOf(rooms.length, "room")}
            </Chip>
          ) : undefined
        }
        title={
          <span className="flex items-center gap-2">
            <MessagesSquare aria-hidden className="h-5 w-5" /> Rooms
          </span>
        }
      />

      {channels.isLoading ? (
        <p
          className="py-8 text-center text-sm text-black/60 dark:text-muted-foreground"
          role="status"
        >
          Loading rooms…
        </p>
      ) : channels.isError ? (
        <QueryError
          description="The server didn't answer, so its rooms can't be listed."
          error={channels.error}
          onRetry={() => void channels.refetch()}
          testId="rooms-load-error"
          title="Couldn't load the rooms"
        />
      ) : rooms.length === 0 ? (
        <EmptyState
          action={
            // Creating a room needs an account: a signed-out visitor sees the empty state without the control.
            existingUserPubkey() !== null ? (
              <Button asChild size="sm">
                <Link params={{ host }} search={{ room: "new" }} to="/c/$host">
                  <Plus aria-hidden className="mr-1 h-4 w-4" /> New room
                </Link>
              </Button>
            ) : undefined
          }
          icon={MessagesSquare}
          testId="rooms-empty"
          title="No rooms yet"
        />
      ) : (
        <ul className="flex flex-col gap-2" data-testid="rooms-list">
          {rooms.map((room) => (
            <li data-testid="rooms-list-row" key={room.id}>
              <Link
                className="flex min-h-11 items-center gap-3 rounded-xl border border-border/60 p-4 transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                params={{ host }}
                search={{ channel: room.id }}
                to="/c/$host"
              >
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-semibold">
                    {room.name}
                  </h2>
                  {room.description ? (
                    <p className="line-clamp-2 text-sm text-muted-foreground">
                      {room.description}
                    </p>
                  ) : null}
                </div>
                {room.type === "forum" ? (
                  <span className="shrink-0 rounded-full bg-black/5 px-2 py-0.5 text-2xs font-medium text-black/70 dark:bg-white/10 dark:text-white/70">
                    Board
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {channels.hasMoreChannels ? (
        <div className="flex justify-center">
          <Button
            disabled={channels.loadingMore}
            onClick={() => void channels.loadMoreChannels()}
            className="max-sm:h-11"
            variant="outline"
          >
            {channels.loadingMore ? "Loading…" : "Show more rooms"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
