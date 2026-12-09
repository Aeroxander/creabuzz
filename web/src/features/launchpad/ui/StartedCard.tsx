/**
 * "Your project is live": one line under the header on the page a founder lands on after Start (`?started=1`): the
 * project's short link and "Copy". It can be put away; the page then drops `?started=1`, so a reload does not bring it
 * back. The weekly reminder and the picture are under "Share" in the header, and when the first update is due is on the
 * record line: nothing here repeats them.
 *
 * When the page offers opening the project to backers (`lib/started-steps.ts`), the line also has "Let people back
 * this", which takes the keyboard and the view to that card's heading. It opens nothing itself: the card's own press is
 * the one way to its dialog.
 */

import { X } from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";

import { OPEN_HEADING_ID } from "@/features/pot/lib/open-state";
import { Button } from "@/shared/ui/button";

import { focusLost } from "@/features/pot/lib/read-failure";

import { projectSharePath } from "../lib/share";
import {
  openCardWait,
  startedSaid,
  startedStatus,
  type startedSteps,
} from "../lib/started-steps";
import type { Launch } from "../models";

/**
 * How long "Let people back this" waits for the card to be drawn: its code loads on its own (the page starts loading it
 * as soon as the card is offered), which on a slow connection can take some seconds. Bounded, so a card that never
 * comes stops the wait, and that is said.
 */
const CARD_WAIT_MS = 15_000;

/** After the wait gave up, how often the line still looks for the card, to take back "has not loaded yet" once it comes. */
const LATE_LOOK_MS = 1_000;

export function StartedCard({
  project,
  steps,
  onDismiss,
}: {
  project: Launch["record"];
  /** The next steps the page offers (`startedSteps`). */
  steps: ReturnType<typeof startedSteps>;
  onDismiss: () => void;
}) {
  // The copy could not be made for the person: the link is shown to copy by hand, and stays.
  const [manual, setManual] = useState(false);
  // The one status line says the newest of what happened (`startedSaid`).
  const [said, say] = useReducer(startedSaid, "none");
  const presses = useRef(0);
  // After the wait gave up, a slow look for the card, so "has not loaded yet" goes once it is drawn.
  const late = useRef<number | null>(null);
  const stopLate = () => {
    if (late.current !== null) window.clearInterval(late.current);
    late.current = null;
  };
  useEffect(
    () => () => {
      if (late.current !== null) window.clearInterval(late.current);
    },
    [],
  );
  /**
   * Bring the Open to backers card into view and put the keyboard on its heading, once the card is drawn. A person who
   * moved on meanwhile keeps their place; a newer press takes over.
   */
  const goToOpenCard = (press: HTMLElement) => {
    presses.current += 1;
    const mine = presses.current;
    const until = performance.now() + CARD_WAIT_MS;
    stopLate();
    say("press");
    const look = () => {
      const heading = document.getElementById(OPEN_HEADING_ID);
      const active = document.activeElement;
      const next = openCardWait({
        drawn: heading !== null,
        focusHere: active === press || focusLost(active, document.body),
        newest: mine === presses.current,
        now: performance.now(),
        until,
      });
      if (next === "go" && heading) {
        heading.scrollIntoView({ block: "start" });
        heading.focus({ preventScroll: true });
      } else if (next === "wait") requestAnimationFrame(look);
      else if (next === "give-up") {
        say("gave-up");
        // Only the sentence is taken back when the card comes: the keyboard stays where the person is.
        late.current = window.setInterval(() => {
          if (!document.getElementById(OPEN_HEADING_ID)) return;
          stopLate();
          say("card-came");
        }, LATE_LOOK_MS);
      }
    };
    look();
  };
  const path = projectSharePath(project);
  const link = `${window.location.origin}${path}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      say("copied");
    } catch {
      setManual(true);
      say("copy-failed");
    }
  };
  return (
    <div
      className="glass flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-primary/40 px-3 py-1.5"
      data-testid="started-card"
    >
      <p className="min-w-0 flex-1 text-sm max-sm:truncate sm:break-all">
        <span className="font-semibold">Your project is live:</span>{" "}
        <span data-testid="started-link-short">
          {window.location.host}
          {path}
        </span>
      </p>
      <Button
        aria-label="Copy link"
        data-testid="started-copy"
        onClick={() => void copy()}
        size="sm"
        type="button"
        variant="outline"
      >
        Copy
      </Button>
      {steps.includes("open-to-backers") ? (
        <Button
          data-testid="started-open-to-backers"
          onClick={(event) => goToOpenCard(event.currentTarget)}
          size="sm"
          type="button"
        >
          Let people back this
        </Button>
      ) : null}
      <Button
        aria-label="Close this line"
        data-testid="started-dismiss"
        onClick={onDismiss}
        size="icon"
        type="button"
        variant="ghost"
      >
        <X aria-hidden className="h-4 w-4" />
      </Button>
      <p
        aria-live="polite"
        className="w-full text-xs text-muted-foreground empty:hidden"
        data-testid="started-copy-status"
        role="status"
      >
        {startedStatus(said)}
      </p>
      {manual ? (
        <input
          aria-label="Your project's link"
          className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
          data-testid="started-link"
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          value={link}
        />
      ) : null}
    </div>
  );
}
