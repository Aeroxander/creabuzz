/**
 * The offer to finish posting a video that is already for sale: shown above the composer's toolbar when this browser holds a
 * note of a sale the network shows and whose post never went out. One press posts it (with the words in the box, if any); the
 * wallet is not asked and nothing is sealed again. The note is dropped once the post is out.
 */

import { useId, useState } from "react";

import { useSocialPublish } from "@/features/social/use-social-actions";
import { failureWords } from "@/shared/lib/readable-error";
import { Button } from "@/shared/ui/button";

import { finishingPost } from "../lib/finish-posting";
import type { PendingSale } from "../lib/item-publish";
import { FINISH_COPY } from "../lib/sale-copy";

export function FinishPosting({
  offer,
  text,
  onPosted,
  testId,
}: {
  offer: PendingSale;
  /** The words in the composer's box. */
  text: string;
  /** The post is out: the note is dropped and the box is cleared by the composer. */
  onPosted: (offer: PendingSale) => void;
  testId: string;
}) {
  const publish = useSocialPublish();
  const [problem, setProblem] = useState<string | null>(null);
  const hintId = useId();
  const post = () => {
    if (publish.isPending) return;
    setProblem(null);
    let template: ReturnType<typeof finishingPost>;
    try {
      template = finishingPost(offer, text);
    } catch (error) {
      setProblem(failureWords(error, FINISH_COPY.cannotSend).text);
      return;
    }
    publish.mutate(template, {
      onSuccess: () => onPosted(offer),
      onError: (error) =>
        setProblem(failureWords(error, FINISH_COPY.notSent).text),
    });
  };
  return (
    // No landmark and no second name for the region: an offer is a passing part of the composer, and its own first line says what it is.
    <div
      className="mb-1 flex flex-col gap-1 rounded-lg border border-border p-3"
      data-testid={`${testId}-finish`}
    >
      <p className="text-sm font-semibold">{FINISH_COPY.title}</p>
      <p className="text-sm text-muted-foreground" id={hintId}>
        {FINISH_COPY.hint}
      </p>
      {problem ? (
        <p
          className="text-sm text-destructive"
          data-testid={`${testId}-finish-problem`}
          role="alert"
        >
          {problem}
        </p>
      ) : null}
      {/* aria-disabled, not disabled: focus stays on the button through the press, and after a failure it is still there to press again. */}
      <Button
        aria-describedby={hintId}
        aria-disabled={publish.isPending || undefined}
        className="self-start aria-disabled:pointer-events-none aria-disabled:opacity-50"
        data-testid={`${testId}-finish-post`}
        onClick={post}
        size="sm"
        type="button"
      >
        {publish.isPending ? FINISH_COPY.working : FINISH_COPY.button}
      </Button>
    </div>
  );
}
