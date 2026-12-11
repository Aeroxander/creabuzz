import { Lock } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/shared/ui/button";

import type { PieceLock } from "@creaton/core/storage/live-keyring.ts";
import { backersLockWords, BACKERS_COPY } from "../lib/live-backers-copy";
import type { PasteDesk } from "../lib/live-backers-keys";

const field =
  "rounded-md border border-border bg-background px-2 py-1.5 text-sm";

/** What the creator picks for a live: for backers only or not, and the test page's stand-in keys. */
export interface BackersChoice {
  on: boolean;
  /** Test only: seconds between keys; "" uses the account's own key for the whole live. */
  seconds: string;
  /** Test only: keys made for this many stretches; "" for all. */
  madeFor: string;
}

export const OPEN_TO_ALL: BackersChoice = {
  on: false,
  seconds: "",
  madeFor: "",
};

/**
 * "Backers only" and the honest limit that goes with it, and (marked test only) the stand-ins for a calendar: a key that
 * changes every few seconds, and how many of those keys exist. Fixed while a live runs.
 */
export function BackersChoiceFields({
  choice,
  onChange,
  disabled,
  keysText,
}: {
  choice: BackersChoice;
  onChange: (next: BackersChoice) => void;
  disabled: boolean;
  /** The test keys made so far, as lines to copy. */
  keysText: string;
}) {
  const hint = useId();
  return (
    <div className="flex flex-col gap-2 text-sm sm:col-span-2">
      <label className="flex items-center gap-1.5 font-semibold max-sm:min-h-11">
        <input
          aria-describedby={choice.on ? hint : undefined}
          checked={choice.on}
          data-testid="live-backers"
          disabled={disabled}
          onChange={(e) => onChange({ ...choice, on: e.target.checked })}
          type="checkbox"
        />
        <Lock aria-hidden className="h-3.5 w-3.5" />
        {BACKERS_COPY.choice}
      </label>
      {choice.on ? (
        <>
          <span
            className="text-xs text-muted-foreground"
            data-testid="live-backers-hint"
            id={hint}
          >
            {BACKERS_COPY.choiceHint} {BACKERS_COPY.keptHere}{" "}
            {BACKERS_COPY.chatHint}
          </span>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="text-xs font-semibold text-muted-foreground">
              {BACKERS_COPY.testHeading}
            </legend>
            <label className="flex flex-col gap-1">
              {BACKERS_COPY.testPeriodLabel}
              <input
                className={field}
                disabled={disabled}
                inputMode="numeric"
                onChange={(e) =>
                  onChange({ ...choice, seconds: e.target.value })
                }
                value={choice.seconds}
                data-testid="live-backers-seconds"
              />
              <span className="text-xs text-muted-foreground">
                {BACKERS_COPY.testPeriodHint}
              </span>
            </label>
            <label className="flex flex-col gap-1">
              {BACKERS_COPY.testMadeForLabel}
              <input
                className={field}
                disabled={disabled}
                inputMode="numeric"
                onChange={(e) =>
                  onChange({ ...choice, madeFor: e.target.value })
                }
                value={choice.madeFor}
                data-testid="live-backers-made-for"
              />
              <span className="text-xs text-muted-foreground">
                {BACKERS_COPY.testMadeForHint}
              </span>
            </label>
            {keysText ? (
              <label className="flex flex-col gap-1 sm:col-span-2">
                {BACKERS_COPY.testKeysLabel}
                <textarea
                  className={`${field} font-mono text-xs`}
                  data-testid="live-backers-keys"
                  onFocus={(e) => e.currentTarget.select()}
                  readOnly
                  rows={3}
                  value={keysText}
                />
              </label>
            ) : null}
          </fieldset>
        </>
      ) : null}
    </div>
  );
}

/**
 * Over the picture of a live the person cannot open: one calm sentence, and "Try again" only where asking again may help
 * (the check for a key did not finish). It is not a status of its own: the live's state line says "Backers only" to a
 * screen reader, once, and this note is what is seen. It stops above the video's control bar so the controls stay
 * reachable; the page shows it only once the picture has played out.
 */
export function BackersNote({
  lock,
  later,
  onTryAgain,
}: {
  lock: PieceLock;
  /** The person was watching until the key changed. */
  later: boolean;
  onTryAgain: () => void;
}) {
  const words = backersLockWords(lock.reason, later);
  return (
    <div
      className="absolute inset-x-0 top-0 bottom-12 flex flex-col items-center justify-center gap-3 rounded-t-md bg-black/80 p-4 text-center text-white"
      data-testid="live-backers-note"
    >
      <Lock aria-hidden className="h-8 w-8" />
      <p className="max-w-xs text-sm" data-testid="live-backers-words">
        {words.text}
      </p>
      {words.retry ? (
        <button
          aria-label={BACKERS_COPY.tryAgainName}
          className="rounded-full border border-white/60 px-4 py-1.5 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black max-sm:min-h-11"
          data-testid="live-backers-retry"
          onClick={onTryAgain}
          type="button"
        >
          {BACKERS_COPY.tryAgain}
        </button>
      ) : null}
    </div>
  );
}

/** Test only: the box a tester pastes keys into, to watch as a backer. Pasting asks the live again from its edge. */
export function PasteKeys({
  desk,
  onUsed,
}: {
  desk: PasteDesk;
  onUsed: () => void;
}) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  return (
    <div className="flex max-w-2xl flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        {BACKERS_COPY.testPasteLabel}
        <textarea
          className={`${field} font-mono text-xs`}
          data-testid="live-backers-paste"
          onChange={(e) => setText(e.target.value)}
          rows={3}
          value={text}
        />
        <span className="text-xs text-muted-foreground">
          {BACKERS_COPY.testPasteHint}
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          data-testid="live-backers-use"
          onClick={() => {
            const taken = desk.paste(text);
            setSaid(BACKERS_COPY.testPasteTaken(taken.added, taken.skipped));
            onUsed();
          }}
        >
          {BACKERS_COPY.testPasteUse}
        </Button>
        {said ? (
          <span
            role="status"
            className="text-xs"
            data-testid="live-backers-taken"
          >
            {said}
          </span>
        ) : null}
      </div>
    </div>
  );
}
