/**
 * Said under the composer right after a stored video was posted, when this build names a storage network: an offer to
 * keep it stored, with "Not now". The composer clears it when it is dismissed or a new post is started.
 */

import type { StoredVideoRef } from "@creaton/core/social/post-video.ts";

import { Button } from "@/shared/ui/button";

import { KEEP_OFFER, KEEP_OFFER_PRESS, NOT_NOW } from "../lib/keep-copy";
import { KeepStoredButton } from "./KeepStoredButton";

export function KeepOfferCard({
  video,
  onDismiss,
  testId,
}: {
  video: StoredVideoRef;
  onDismiss: () => void;
  testId: string;
}) {
  return (
    <div
      className="mb-2 mt-1 flex flex-col gap-2 rounded-xl border border-foreground/10 p-3"
      data-testid={`${testId}-keep-offer`}
    >
      <p className="text-sm" role="status">
        {KEEP_OFFER}
      </p>
      <div className="flex flex-wrap gap-2">
        <KeepStoredButton video={video}>
          {(open, ref) => (
            <Button
              data-testid={`${testId}-keep-offer-press`}
              onClick={open}
              ref={ref}
              size="sm"
              type="button"
            >
              {KEEP_OFFER_PRESS}
            </Button>
          )}
        </KeepStoredButton>
        <Button
          data-testid={`${testId}-keep-offer-dismiss`}
          onClick={onDismiss}
          size="sm"
          type="button"
          variant="ghost"
        >
          {NOT_NOW}
        </Button>
      </div>
    </div>
  );
}
