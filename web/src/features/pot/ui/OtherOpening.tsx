/**
 * On the Money card, for the founder: another opening of the project that this browser remembers and the page is not
 * tied to (`noteBeside`). It happens when Finish linking found the page already tied to an earlier opening: the Open to
 * backers card, which held the note, is gone once the page names a pot, so the note is said here, with the one thing
 * to do. A note for the very key the page names is no longer needed and is forgotten without a word.
 */

import { useEffect, useRef, useState } from "react";

import {
  launchCoordinate,
  type LaunchRecord,
} from "@/features/launchpad/models";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { Button } from "@/shared/ui/button";

import { browserStore, clearOpenNote, readOpenNote } from "../lib/open-note";
import { noteBeside } from "../lib/open-state";
import { FORGET_OTHER_LABEL, otherOpeningWords } from "../lib/open-words";
import { potNetwork } from "../lib/pot-network";
import { focusLost } from "../lib/read-failure";

export function OtherOpening({
  record,
  heading,
}: {
  record: LaunchRecord;
  /** The Money card's heading: where focus goes once the line is gone with its button. */
  heading: () => HTMLElement | null;
}) {
  const network = potNetwork();
  const coordinate = launchCoordinate(record.author, record.id);
  const place = network
    ? {
        server: relayWsUrl(),
        chainId: network.chainId,
        launcher: network.launcher,
      }
    : null;
  const where = place
    ? `${place.server}|${place.chainId}|${place.launcher}|${coordinate}`
    : "";
  const [kept, setKept] = useState(() => ({
    where,
    note: place ? readOpenNote(browserStore(), place, coordinate) : null,
  }));
  // Another project or network on the same card: read its own note.
  const note =
    kept.where === where
      ? kept.note
      : place
        ? readOpenNote(browserStore(), place, coordinate)
        : null;
  if (kept.where !== where) setKept({ where, note });
  const beside = noteBeside(note, record.chainKey);
  useEffect(() => {
    if (beside !== "tied" || !place) return;
    clearOpenNote(browserStore(), place, coordinate);
    setKept({ where, note: null });
  });
  const forgot = useRef(false);
  useEffect(() => {
    if (beside !== "none" || !forgot.current) return;
    forgot.current = false;
    if (focusLost(document.activeElement, document.body)) heading()?.focus();
  });
  if (beside !== "other" || note === null || place === null) return null;
  return (
    <div
      className="mt-2 flex flex-col items-start gap-2"
      data-testid="project-pot-other-opening"
    >
      <p className="text-sm text-muted-foreground">
        {otherOpeningWords(note.account)}
      </p>
      <Button
        onClick={() => {
          clearOpenNote(browserStore(), place, coordinate);
          forgot.current = true;
          setKept({ where, note: null });
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        {FORGET_OTHER_LABEL}
      </Button>
    </div>
  );
}
