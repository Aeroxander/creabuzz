/**
 * "I can do this" on a request: one press opens a short optional note, Send makes the offer, and the button becomes
 * "You offered". Signed out it is a link to the request on its project's page, where the sign-up is. Nothing here is a
 * promise: the note says the offer is public, as the project's own "I can help" does.
 */

import { Link } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useId, useRef, useState } from "react";

import { withReason } from "@/features/launchpad/lib/removals";
import { NoteBox } from "@/features/launchpad/ui/NoteBox";
import { useHelpActions } from "@/features/launchpad/use-help-requests";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";

import type { WorkCard } from "../lib/work-board";
import { useWork } from "./work-context";

function OfferBox({
  card,
  onCancel,
  onSent,
  id,
}: {
  card: WorkCard;
  onCancel: () => void;
  onSent: () => void;
  id: string;
}) {
  const actions = useHelpActions(card.project);
  return (
    <div className="flex flex-col gap-2" id={id}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip icon={Globe} tone="neutral">
          Public
        </Chip>
      </div>
      <NoteBox
        hint="Your offer and your note are public: anyone can read them."
        busy={actions.offer.isPending}
        failed={
          actions.offer.isError
            ? withReason("Your offer was not sent.", actions.offer.error)
            : null
        }
        label="Note (optional)"
        onCancel={onCancel}
        onSend={async (note) => {
          try {
            // Awaited, not a callback on the call: once the offer is read back the card turns the box into "You
            // offered" and this box is gone, and a callback of a box that is gone is never called.
            await actions.offer.mutateAsync({
              updateId: card.updateId as string,
              updateAuthor: card.updateAuthor as string,
              note,
            });
            onSent();
          } catch {
            // Said in the box (`actions.offer.isError`), with Try again.
          }
        }}
        placeholder=""
        send="Send offer"
        sending="Sending…"
        testId="work-offer-box"
      />
    </div>
  );
}

export function OfferInline({
  card,
  onSent,
}: {
  card: WorkCard;
  /** The offer went through: the card turns its button into "You offered". */
  onSent: () => void;
}) {
  const { me } = useWork();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const boxId = useId();
  const name = `I can do this: ${card.project.name}`;
  if (!me) {
    return (
      <Button asChild size="sm">
        <Link
          aria-label={name}
          data-testid="work-open-do"
          hash={card.hash}
          params={{ launchId: card.project.id }}
          search={{ author: card.project.author, tab: "updates" }}
          to="/launchpad/$launchId"
        >
          I can do this
        </Link>
      </Button>
    );
  }
  return (
    <>
      <Button
        aria-controls={open ? boxId : undefined}
        aria-expanded={open}
        aria-label={name}
        data-testid="work-open-do"
        onClick={() => setOpen((was) => !was)}
        ref={button}
        size="sm"
        type="button"
      >
        I can do this
      </Button>
      {open ? (
        <OfferBox
          card={card}
          id={boxId}
          onCancel={() => {
            // The box was opened from this button: back to it, never to the page.
            button.current?.focus();
            setOpen(false);
          }}
          onSent={onSent}
        />
      ) : null}
    </>
  );
}
