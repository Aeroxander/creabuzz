import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import {
  resolveUserName,
  resolveUserSecondaryName,
} from "@/features/profiles/use-profiles";
import { PersonSearch } from "@/features/social/ui/PersonSearch";
import { usePeople } from "@/features/social/use-people";
import { FailureNote } from "@/shared/ui/failure-note";
import { MODAL_BACKDROP_BLUR_CLASS } from "@/shared/ui/modalBackdrop";
import { MODAL_CONTENT_MOTION_CLASS } from "@/shared/ui/modalMotion";
import { UserAvatar } from "@/shared/ui/UserAvatar";
import { useFocusTrap } from "@/shared/ui/use-focus-trap";

import {
  addedWords,
  alreadyWords,
  notReadyWords,
  removedWords,
  removeName,
  WATCH_COPY,
} from "../lib/watch-copy";
import { type Outcome, useWatchSheet } from "../use-watch-sheet";

function outcomeWords(outcome: NonNullable<Outcome>, name: string): string {
  switch (outcome.kind) {
    case "added":
      return addedWords(name);
    case "already":
      return alreadyWords(name);
    case "removed":
      return removedWords(name);
    case "not-ready":
      return notReadyWords(name);
  }
}

/**
 * The sheet where a creator chooses who can watch their private videos: the people on the list (each with a way to take
 * them off), a search to add more (the people they follow first), and what each choice means, in plain words. Changes
 * are announced politely; a change that did not reach the server says so and offers to send it again.
 */
export default function WatchSheet({
  creator,
  onClose,
}: {
  creator: string;
  onClose: () => void;
}) {
  const sheet = useWatchSheet(creator);
  const { load, people, notSent, busy, outcome, failure } = sheet;
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusTrap(panelRef);
  const known = usePeople([
    ...people.map((p) => p.person),
    ...(outcome ? [outcome.person] : []),
  ]);
  const nameOf = (pubkey: string) => resolveUserName(known[pubkey], pubkey);

  // Escape closes: the same way in as the Close button and the backdrop.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the sheet mounts fresh on every open, so this runs once per open
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        aria-label={WATCH_COPY.close}
        className={`absolute inset-0 cursor-default bg-black/40 ${MODAL_BACKDROP_BLUR_CLASS}`}
        onClick={onClose}
        tabIndex={-1}
        type="button"
      />
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={`relative max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-foreground/10 bg-background p-4 text-foreground shadow-xl ${MODAL_CONTENT_MOTION_CLASS}`}
        data-testid="watch-sheet"
        ref={panelRef}
        role="dialog"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold" id={titleId}>
            {WATCH_COPY.title}
          </h2>
          <button
            aria-label={WATCH_COPY.close}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10 max-sm:min-h-11 max-sm:min-w-11"
            data-testid="watch-sheet-close"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
        <p className="mb-3 text-sm text-muted-foreground">{WATCH_COPY.intro}</p>

        {load.state === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">
            {WATCH_COPY.loading}
          </p>
        ) : load.state === "no-secret" ? (
          <p
            className="text-sm"
            data-testid="watch-sheet-no-secret"
            role="alert"
          >
            {WATCH_COPY.noSecret}
          </p>
        ) : load.state === "failed" ? (
          <FailureNote failure={load.failure} testId="watch-sheet-failed" />
        ) : (
          <>
            <h3 className="text-sm font-semibold">
              {WATCH_COPY.peopleHeading}
            </h3>
            {people.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {WATCH_COPY.nobody}
              </p>
            ) : (
              <ul className="mt-1" data-testid="watch-sheet-people">
                {people.map((entry) => (
                  <li
                    className="flex items-center gap-3 py-1.5"
                    data-testid="watch-sheet-person"
                    key={entry.person}
                  >
                    <UserAvatar
                      avatarUrl={known[entry.person]?.picture ?? null}
                      displayName={nameOf(entry.person)}
                    />
                    <span className="min-w-0 flex-1 text-sm leading-5">
                      <span className="block truncate font-bold">
                        {nameOf(entry.person)}
                      </span>
                      <span className="block truncate text-muted-foreground">
                        {resolveUserSecondaryName(
                          known[entry.person],
                          entry.person,
                        )}
                      </span>
                    </span>
                    <button
                      aria-label={removeName(nameOf(entry.person))}
                      className="rounded-full border border-foreground/20 px-3 py-1 text-sm font-semibold hover:bg-black/5 disabled:opacity-60 dark:hover:bg-white/10 max-sm:min-h-11"
                      data-testid="watch-sheet-remove"
                      disabled={busy}
                      onClick={() => sheet.remove(entry.person)}
                      type="button"
                    >
                      {WATCH_COPY.remove}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {WATCH_COPY.removalNote}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {WATCH_COPY.copyNote}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {WATCH_COPY.publicNote}
            </p>
            <p
              className="mt-2 text-xs text-muted-foreground"
              data-testid="watch-sheet-kept-here"
            >
              {WATCH_COPY.keptHere}
            </p>

            <div className="mt-4">
              <PersonSearch
                disabled={busy}
                inputId="watch-sheet-search"
                inputRef={inputRef}
                inputTestId="watch-sheet-search"
                label={WATCH_COPY.searchLabel}
                me={creator}
                onPick={(pubkey) => {
                  if (!busy) sheet.add(pubkey);
                }}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                {WATCH_COPY.newPeopleNote}
              </p>
            </div>

            <div
              aria-live="polite"
              className="mt-3 text-sm"
              data-testid="watch-sheet-status"
              role="status"
            >
              {busy ? WATCH_COPY.working : null}
              {!busy && outcome
                ? outcomeWords(outcome, nameOf(outcome.person))
                : null}
            </div>
            {failure ? (
              <FailureNote failure={failure} testId="watch-sheet-error" />
            ) : null}
            {notSent && !busy ? (
              <div className="mt-3 text-sm" data-testid="watch-sheet-not-sent">
                <p>{WATCH_COPY.notSent}</p>
                <button
                  className="mt-2 rounded-full border border-foreground/20 px-3 py-1 font-semibold hover:bg-black/5 dark:hover:bg-white/10 max-sm:min-h-11"
                  data-testid="watch-sheet-retry"
                  onClick={() => sheet.retry()}
                  type="button"
                >
                  {WATCH_COPY.tryAgain}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
