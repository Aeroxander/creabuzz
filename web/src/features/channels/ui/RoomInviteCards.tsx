import { Bot, Link2, UserPlus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toast } from "sonner";

import { MoreInfo } from "@/shared/ui/more-info";

const TILE =
  "flex min-h-11 items-center gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 text-left transition-colors hover:bg-muted/50";

function Tile({
  icon: Icon,
  label,
  testId,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  testId: string;
  onClick: () => void;
}) {
  return (
    <button
      className={TILE}
      data-testid={testId}
      onClick={onClick}
      type="button"
    >
      <Icon aria-hidden className="h-4 w-4 shrink-0 text-primary-ink" />
      <span className="text-xs font-semibold text-foreground">{label}</span>
    </button>
  );
}

/**
 * Invitation tiles under a room's header, the desktop's treatment: they are the next step for a new room, and as
 * buttons in the header row they read as chrome. Each tile carries its title and icon; what each does sits behind one
 * info button under the tiles (never a hover-only tooltip). The room shows them only to someone signed in, and never in
 * a direct thread, whose people are fixed.
 *
 * What "people" means depends on the room and the reader: a private room's own list (a link lets nobody in); the
 * community's invite links, for whoever runs it; otherwise a link to the room, which lets in only those the community
 * already lets in.
 */
export function RoomInviteCards({
  onShowFleet,
  onShowPeople,
  onShowRoomPeople,
}: {
  /** Open the AI helpers page; only for whoever runs the community. */
  onShowFleet?: () => void;
  /** Open the community's People page, where invite links are made; only for whoever runs the community. */
  onShowPeople?: () => void;
  /** Open a private room's list of who can read it. */
  onShowRoomPeople?: () => void;
}) {
  const copyLink = () => {
    const url = window.location.href;
    if (navigator.clipboard) {
      void navigator.clipboard
        .writeText(url)
        .then(() => toast.success("Link to this room copied"))
        .catch(() => toast.error("Couldn't copy the link"));
    } else {
      toast.error("Couldn't copy the link");
    }
  };
  const people = onShowRoomPeople
    ? {
        title: "Add people",
        detail: "Choose who can read it.",
        icon: UserPlus,
        open: onShowRoomPeople,
      }
    : onShowPeople
      ? {
          title: "Add people",
          detail: "Make an invite link.",
          icon: UserPlus,
          open: onShowPeople,
        }
      : {
          title: "Share this room",
          detail: "Copy a link to this room.",
          icon: Link2,
          open: copyLink,
        };
  return (
    <div className="flex flex-col gap-1 px-4 pb-1">
      <div className="flex flex-wrap items-center gap-2">
        {onShowFleet ? (
          <Tile
            icon={Bot}
            label="Add an AI helper"
            onClick={onShowFleet}
            testId="channel-add-agent"
          />
        ) : null}
        <Tile
          icon={people.icon}
          label={people.title}
          onClick={people.open}
          testId="channel-add-people"
        />
      </div>
      <MoreInfo label="What these do" testId="room-invite-info">
        <div className="flex flex-col gap-1" data-testid="room-invite-details">
          {onShowFleet ? <p>Give this room a helper.</p> : null}
          <p>{people.detail}</p>
        </div>
      </MoreInfo>
    </div>
  );
}
