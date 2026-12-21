import type { GameHeart } from "@creaton/core/project/game.ts";
import { Heart } from "lucide-react";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button } from "../../ui/button";
import { useToast } from "../../ui/toast";
import type { Project } from "../project/project-record";
import { useHeartGame } from "./use-games";

/**
 * A heart on a game. Like a like on a post, it is kept once given: pressing it again changes nothing. The count is the
 * newest vote of every person on the project's address, so an edit of the record does not clear it.
 */
export function HeartGame({
  project,
  heart,
}: {
  project: Project;
  heart: GameHeart;
}) {
  const requireAccount = useRequireAccount();
  const heartGame = useHeartGame();
  const toast = useToast();
  const liked = heart.mine !== null;
  const count = `${heart.hearts} ${heart.hearts === 1 ? "heart" : "hearts"}`;
  return (
    <Button
      aria-label={
        liked
          ? `You hearted ${project.name}. ${count}.`
          : `Heart ${project.name}. ${count}.`
      }
      aria-pressed={liked}
      data-testid="game-heart"
      disabled={heartGame.isPending}
      onClick={() => {
        if (liked) return;
        requireAccount(() =>
          heartGame.mutate(project, {
            onError: (error) => toast(error.message, "problem"),
          }),
        );
      }}
      size="sm"
      variant="secondary"
    >
      <Heart
        aria-hidden="true"
        className={liked ? "text-mint-ink" : undefined}
        fill={liked ? "currentColor" : "none"}
        size={18}
      />
      <span aria-hidden="true" className="num">
        {heart.hearts}
      </span>
    </Button>
  );
}
