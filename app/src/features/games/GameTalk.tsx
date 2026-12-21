import { readFailureWords } from "@creaton/core/client/readable-error.ts";
import { MessageCircle, PenLine } from "lucide-react";
import { useState } from "react";
import { useProfiles } from "../../lib/profiles";
import { useRequireAccount } from "../../lib/use-require-account";
import { Button } from "../../ui/button";
import { Card } from "../../ui/card";
import { EmptyState } from "../../ui/empty-state";
import { RetryAction } from "../account/RetryAction";
import { LazyComposer } from "../posts/LazyComposer";
import { PostCard } from "../posts/PostCard";
import { engagementOf, useEngagement } from "../posts/use-posts";
import { useVisiblePosts } from "../safety/use-hidden";
import type { Project } from "../project/project-record";
import { useGameTalk } from "./use-games";

/**
 * Talk about a game: the ordinary project posts, each a real post with likes and a thread (PostCard), written in the
 * same composer as everywhere else. The composer names the project, so a note posted here is the same record the
 * project's page shows.
 */
export function GameTalk({ project }: { project: Project }) {
  const [composing, setComposing] = useState(false);
  const requireAccount = useRequireAccount();
  const talk = useGameTalk(project.coordinate);
  const visible = useVisiblePosts(talk.data);
  const posts = visible.shown;
  const engagement = useEngagement(posts.map((post) => post.id)).data;
  const profiles = useProfiles(posts.map((post) => post.pubkey)).data;

  return (
    <section className="flex flex-col gap-3" data-testid="game-talk">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="headline text-xl">Talk</h2>
        {posts.length > 0 ? (
          <p className="text-xs text-muted">
            {posts.length} {posts.length === 1 ? "post" : "posts"}
          </p>
        ) : null}
      </div>
      <Button
        block
        data-testid="game-talk-write"
        onClick={() => requireAccount(() => setComposing(true))}
        variant="secondary"
      >
        <PenLine aria-hidden="true" size={18} />
        Say something about this game
      </Button>
      <LazyComposer
        launch={{ pubkey: project.author, id: project.id }}
        onOpenChange={setComposing}
        open={composing}
        title={`Post about ${project.name}`}
      />
      {talk.isPending ? (
        <Card className="h-24 animate-pulse" tone="plain" />
      ) : talk.isError ? (
        <EmptyState
          action={
            <RetryAction
              error={talk.error}
              onRetry={() => void talk.refetch()}
            />
          }
          title="Talk could not be read"
        >
          {readFailureWords(talk.error).text}
        </EmptyState>
      ) : posts.length === 0 ? (
        <EmptyState
          icon={<MessageCircle size={26} />}
          testId="game-talk-empty"
          title="No talk yet"
        >
          Ask something or say what you found. Posts here also show on the
          project's page.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-3" data-testid="game-talk-posts">
          {posts.map((post) => (
            <PostCard
              engagement={engagementOf(engagement, post.id)}
              event={post}
              key={post.id}
              profiles={profiles}
            />
          ))}
        </div>
      )}
    </section>
  );
}
