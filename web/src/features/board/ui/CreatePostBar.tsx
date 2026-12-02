/**
 * "Create a post": one row at the top of a board that looks like a place to write, with the reader's picture. It is one
 * button, not a field: pressing it (or Enter, or Space) opens the composer right under it. Signed out it still shows
 * and says what is needed; muted, it is disabled with the reason said (never hidden).
 */

import { ImagePlus, User } from "lucide-react";
import { forwardRef } from "react";

import { resolveUserName } from "@/features/profiles/use-profiles";
import { usePeople } from "@/features/social/use-people";
import { UserAvatar } from "@/shared/ui/UserAvatar";

export const CreatePostBar = forwardRef<
  HTMLButtonElement,
  {
    me: string | null;
    /** Why the reader cannot post here (muted on this board), or null. */
    mutedReason: string | null;
    /** The composer under the bar is open. */
    open: boolean;
    onCreate: () => void;
  }
>(function CreatePostBar({ me, mutedReason, open, onCreate }, ref) {
  const mine = usePeople(me ? [me] : [])[me ?? ""];
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-2 pl-3">
      {me ? (
        <UserAvatar
          avatarUrl={mine?.picture ?? null}
          className="h-8 w-8"
          displayName={resolveUserName(mine, me)}
        />
      ) : (
        <span
          aria-hidden
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-foreground/10 text-muted-foreground"
        >
          <User className="h-4 w-4" />
        </span>
      )}
      <button
        aria-describedby={mutedReason !== null ? "board-muted-note" : undefined}
        aria-expanded={open}
        className="flex h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg bg-foreground/[0.06] px-4 text-left text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.09] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        data-testid="board-new-post"
        disabled={mutedReason !== null}
        onClick={onCreate}
        ref={ref}
        title={mutedReason ?? undefined}
        type="button"
      >
        <span>Create a post</span>
        <ImagePlus aria-hidden className="h-4 w-4 shrink-0" />
      </button>
    </div>
  );
});
