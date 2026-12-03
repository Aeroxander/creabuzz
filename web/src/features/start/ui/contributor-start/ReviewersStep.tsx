import { type ReactNode, useRef, useState } from "react";

import {
  PeoplePicker,
  TextAreaField,
  TextField,
} from "@/features/launchpad/ui/decision-fields";
import { usePeopleWithWallets } from "@/features/launchpad/use-people";
import { TriangleAlert } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import {
  everyReviewerMustAgree,
  quorumSentence,
  reviewQuorum,
  withReviewer,
  withoutReviewer,
} from "../../lib/contributor-project";
import {
  QUORUM_HINT,
  TIES_HINT,
  TIES_SHOWN,
} from "../../lib/contributor-start-copy";
import { ReviewersPicked } from "../ReviewersPicked";
import { Disclosure } from "./Disclosure";
import { ReviewerChips, useReviewerEntries } from "./ReviewerChips";
import type { StepProps } from "./types";

/**
 * Who checks the work: the people named as chips, the picker and the paste box to add them, how many must agree in one
 * sentence (changed on request), and how the founder knows them. The reviewers box stays the one place the list lives;
 * the chips are read from it and removing one rewrites it.
 */
export function ReviewersStep({
  draft,
  set,
  patch,
  errorFor,
  me,
  leave,
}: StepProps & {
  /** The founder, who is never offered as a reviewer. */
  me: string | null;
  /** The way out beside "nobody to pick". */
  leave: ReactNode;
}) {
  const people = usePeopleWithWallets();
  const entries = useReviewerEntries(draft.reviewers);
  const root = useRef<HTMLDivElement | null>(null);
  // Picking someone already among the reviewers changes nothing: said, instead of doing nothing.
  const [note, setNote] = useState<string | null>(null);
  const [quorumAsked, setQuorumAsked] = useState(false);
  const count = entries.length;
  const mustAgree = reviewQuorum(count, draft.quorum);
  const quorumOpen =
    quorumAsked || draft.quorum.trim() !== "" || errorFor("quorum") !== null;
  const everyone = everyReviewerMustAgree(count, draft.quorum);
  // With two named, more than half is both: only another reviewer helps.
  const majorityHelps = reviewQuorum(count, "") < count;
  const others = (people.data ?? []).filter((person) => person.pubkey !== me);
  // The box is the only way to name someone when nobody here can be picked; a problem with it is never left hidden.
  const pasteOnly = people.isError || (people.isSuccess && others.length === 0);

  const focusPickerOrBox = () =>
    requestAnimationFrame(() =>
      (
        root.current?.querySelector<HTMLElement>(
          '[data-testid="contributor-reviewers-people"]',
        ) ??
        root.current?.querySelector<HTMLElement>(
          '[data-testid="contributor-reviewers"]',
        )
      )?.focus(),
    );

  return (
    <div className="flex flex-col gap-4" ref={root}>
      <ReviewerChips
        entries={entries}
        onRemove={(address) => {
          setNote(null);
          patch({ reviewers: withoutReviewer(draft.reviewers, address) });
          focusPickerOrBox();
        }}
      />
      <div className="flex flex-col items-start gap-2 max-sm:[&_select]:h-11 max-sm:[&_select]:w-full max-sm:[&>div]:w-full">
        <PeoplePicker
          exclude={me ? [me] : []}
          onPick={(address) => {
            const next = withReviewer(draft.reviewers, address);
            setNote(next.added ? null : "That person is already a reviewer.");
            if (next.added) patch({ reviewers: next.text });
          }}
          testId="contributor-reviewers-people"
        />
        <ReviewersPicked leave={leave} me={me} />
      </div>
      {/* Always there, so a screen reader hears the note when it appears. */}
      <p
        className={note ? "text-xs text-muted-foreground" : "sr-only"}
        data-testid="contributor-reviewers-already"
        role="status"
      >
        {note}
      </p>
      <Disclosure
        forceOpen={pasteOnly || errorFor("reviewers") !== null}
        label="Paste addresses"
        testId="contributor-reviewers-paste"
      >
        <TextAreaField
          error={errorFor("reviewers")}
          label="Addresses, one on each line"
          onChange={(value) => {
            // Whatever the note said about the last pick no longer holds once the list is edited by hand.
            setNote(null);
            set("reviewers")(value);
          }}
          testId="contributor-reviewers"
          value={draft.reviewers}
        />
      </Disclosure>

      {count > 0 &&
      Number.isInteger(mustAgree) &&
      mustAgree >= 1 &&
      mustAgree <= count ? (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span data-testid="contributor-quorum-said">
            {quorumSentence(count, mustAgree)}
          </span>
          {quorumOpen ? null : (
            <Button
              aria-label="Change how many reviewers must agree"
              className="h-auto px-1 py-0.5 text-xs text-primary-ink underline max-sm:h-11"
              data-testid="contributor-quorum-change"
              onClick={() => {
                setQuorumAsked(true);
                requestAnimationFrame(() =>
                  root.current
                    ?.querySelector<HTMLElement>(
                      '[data-testid="contributor-quorum"]',
                    )
                    ?.focus(),
                );
              }}
              size="sm"
              type="button"
              variant="link"
            >
              Change
            </Button>
          )}
        </p>
      ) : null}
      {quorumOpen ? (
        <div className="max-w-xs max-sm:[&_input]:h-11">
          <TextField
            error={errorFor("quorum")}
            inputMode="numeric"
            label="How many reviewers must agree"
            onChange={set("quorum")}
            hint={QUORUM_HINT}
            testId="contributor-quorum"
            value={draft.quorum}
          />
        </div>
      ) : null}
      {everyone ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="contributor-quorum-all"
        >
          <Chip icon={TriangleAlert} tone="warning">
            Could get stuck
          </Chip>
          <MoreInfo label="Why?">
            If they split, or one doesn&apos;t answer, that piece of work stays
            stuck until its deadline passes.{" "}
            {majorityHelps
              ? "Name another reviewer, or let more than half of them decide."
              : "Name another reviewer."}
          </MoreInfo>
          {majorityHelps ? (
            <Button
              data-testid="contributor-quorum-majority"
              onClick={() => patch({ quorum: "" })}
              size="sm"
              type="button"
              variant="outline"
            >
              Let more than half decide
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="info">{TIES_SHOWN}</Chip>
      </div>
      <TextAreaField
        error={errorFor("reviewerTies")}
        hint={TIES_HINT}
        label="How do you know them?"
        onChange={set("reviewerTies")}
        rows={2}
        testId="contributor-reviewer-ties"
        value={draft.reviewerTies ?? ""}
      />
    </div>
  );
}
