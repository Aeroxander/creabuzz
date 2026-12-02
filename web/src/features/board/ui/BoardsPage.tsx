/**
 * The Boards page: every board on this server to find, join and start, in the social column beside Home. Its place in
 * the side menu is between Explore and Notifications, and anyone can look. "Start a board" is in the bar above and stays
 * there while its form is open, so closing the form gives keyboard focus back to it.
 */

import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { needAccountTo } from "@/features/identity/lib/account-copy";
import { PageBar, SocialShell } from "@/features/social/ui/SocialShell";
import { existingUserPubkey } from "@/shared/lib/identity";
import { Button } from "@/shared/ui/button";

import { BoardDirectory } from "./BoardDirectory";

export function BoardsPage() {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const startButton = useRef<HTMLButtonElement | null>(null);

  const start = () => {
    if (existingUserPubkey() === null) {
      toast.error(needAccountTo("start a board"));
      return;
    }
    setStarting(true);
  };

  return (
    <SocialShell>
      <PageBar
        actions={
          <Button
            aria-controls={starting ? "start-board-form" : undefined}
            aria-expanded={starting}
            data-testid="board-directory-start"
            onClick={start}
            ref={startButton}
            size="sm"
          >
            Start a board
          </Button>
        }
        title="Boards"
      />
      <BoardDirectory
        onStart={start}
        onStartDone={() => {
          setStarting(false);
          // The form is gone with the focus that was in it: put it back on the button that opened it.
          startButton.current?.focus();
        }}
        onStarted={(boardId) => {
          setStarting(false);
          void navigate({ to: "/b/$boardId", params: { boardId } });
        }}
        starting={starting}
      />
    </SocialShell>
  );
}
