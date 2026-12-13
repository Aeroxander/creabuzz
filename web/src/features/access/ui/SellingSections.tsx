/**
 * The sections of the Selling card, drawn from the view model (`lib/selling-view.ts`): changes that wait, posts for sale,
 * passes, the subscription, backers, where sales money goes and earnings. Each section is a labelled group with its own
 * heading; each press is a real button whose name says what it is for ("Edit Post 5"), and a press that cannot work yet
 * keeps its place in the tab order, with the reason as its description, so a keyboard never loses it.
 */

import type { SellingRead } from "@creaton/core/storage/access-selling-read.ts";
import { type ReactNode, useId } from "react";

import { Button } from "@/shared/ui/button";

import type { EarningsView, PendingRow, PostRow } from "../lib/selling-view";
import * as words from "../lib/selling-words";

/** Registers a press so focus can come back to it when its dialog closes. */
export type Bind = (key: string) => (el: HTMLElement | null) => void;

/** A section: a heading, then what it says. */
function Section({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-2 border-t border-border pt-4"
      data-testid={testId}
    >
      <h3 className="text-sm font-semibold" id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A press: `label` is what is seen, `name` (when different) is the whole name read out. */
function Press({
  label,
  name,
  onPress,
  bindRef,
  testId,
  variant = "outline",
  describedBy,
  off = false,
}: {
  label: string;
  name?: string;
  onPress: () => void;
  bindRef: (el: HTMLElement | null) => void;
  testId: string;
  variant?: "outline" | "default";
  describedBy?: string;
  /** Looks and says it cannot be pressed now; stays focusable and does nothing. */
  off?: boolean;
}) {
  return (
    <Button
      aria-describedby={describedBy}
      aria-disabled={off || undefined}
      aria-label={name}
      className="self-start"
      data-testid={testId}
      onClick={() => {
        if (!off) onPress();
      }}
      ref={bindRef as (el: HTMLButtonElement | null) => void}
      size="sm"
      type="button"
      variant={variant}
    >
      {label}
    </Button>
  );
}

export function PendingSection({
  rows,
  bind,
  onCancel,
  onApply,
}: {
  rows: readonly PendingRow[];
  bind: Bind;
  onCancel: (row: PendingRow) => void;
  onApply: (row: PendingRow) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <Section testId="selling-pending" title={words.PENDING_TITLE}>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const later = `selling-pending-${row.key}-later`;
          return (
            <li
              className="flex flex-col gap-2"
              data-testid={`selling-pending-${row.key}`}
              key={row.key}
            >
              <p className="text-sm">{row.text}</p>
              {row.key === "rise" ? (
                <p className="text-sm text-muted-foreground">
                  {words.RISE_RENEWAL_NOTE}
                </p>
              ) : null}
              {row.key === "payout" ? (
                <p className="text-sm text-muted-foreground">
                  {words.PAYOUT_PENDING_AGAIN}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {row.cancel ? (
                  <Press
                    bindRef={bind(`pending-cancel-${row.key}`)}
                    label={
                      row.key === "rise"
                        ? words.CANCEL_RISE_BUTTON
                        : words.CANCEL_CHANGE_BUTTON
                    }
                    onPress={() => onCancel(row)}
                    testId={`selling-pending-${row.key}-cancel`}
                  />
                ) : null}
                {row.apply ? (
                  <>
                    <Press
                      bindRef={bind(`pending-apply-${row.key}`)}
                      describedBy={row.apply === "later" ? later : undefined}
                      label={
                        row.key === "payout"
                          ? words.PAYOUT_APPLY_BUTTON
                          : words.APPLY_CHANGE_BUTTON
                      }
                      off={row.apply === "later"}
                      onPress={() => onApply(row)}
                      testId={`selling-pending-${row.key}-apply`}
                    />
                    {row.apply === "later" ? (
                      <p
                        className="self-center text-xs text-muted-foreground"
                        id={later}
                      >
                        {words.notDueYet(row.date)}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function PostsSection({
  rows,
  count,
  line,
  bind,
  onEdit,
}: {
  rows: readonly PostRow[];
  /** How many are for sale now (`forSaleLine`), or null when no post was put up. */
  line: string | null;
  /** How many posts the project has put up in all. */
  count: number;
  bind: Bind;
  onEdit: (number: number) => void;
}) {
  return (
    <Section testId="selling-posts" title={words.POSTS_TITLE}>
      {line ? (
        <p className="text-sm" data-testid="selling-posts-count">
          {line}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="selling-posts-none"
        >
          {words.POSTS_NONE}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map((row) => (
            <li
              className="flex flex-wrap items-center justify-between gap-2 py-2"
              data-testid={`selling-post-${row.number}`}
              key={row.number}
            >
              <div className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{row.name}</span>
                <span className="text-xs text-muted-foreground">
                  {row.putUp}
                </span>
                <span className="text-sm">{row.price}</span>
                <span className="text-xs text-muted-foreground">
                  {row.backers}
                </span>
              </div>
              <Press
                bindRef={bind(`post-${row.number}`)}
                label="Edit"
                name={`Edit ${row.name}`}
                onPress={() => onEdit(row.number)}
                testId={`selling-post-edit-${row.number}`}
              />
            </li>
          ))}
        </ul>
      )}
      {count > rows.length ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="selling-posts-cut"
        >
          {words.postsCut(rows.length, count)}
        </p>
      ) : null}
      <p
        className="text-xs text-muted-foreground"
        data-testid="selling-posts-older"
      >
        {words.OLDER_POSTS_NOTE}
      </p>
    </Section>
  );
}

export function PassesSection({
  passes,
  bind,
  onChange,
}: {
  passes: SellingRead["passes"];
  bind: Bind;
  onChange: () => void;
}) {
  return (
    <Section testId="selling-passes" title="Passes">
      <dl className="flex flex-col divide-y divide-border">
        {words.PASS_SCOPES.map(({ key, label, meaning }) => (
          <div
            className="flex flex-wrap items-baseline justify-between gap-2 py-1.5"
            key={key}
          >
            <dt className="flex min-w-0 flex-col text-sm">
              {label}
              <span className="text-xs text-muted-foreground">{meaning}</span>
            </dt>
            <dd
              className="text-sm font-semibold"
              data-testid={`selling-pass-${key}`}
            >
              {words.priceOrOff(passes[key])}
            </dd>
          </div>
        ))}
      </dl>
      <Press
        bindRef={bind("passes")}
        label={words.PASSES_BUTTON}
        onPress={onChange}
        testId="selling-passes-change"
      />
    </Section>
  );
}

export function SubscriptionSection({
  terms,
  bind,
  onChange,
}: {
  terms: SellingRead["subscription"];
  bind: Bind;
  onChange: () => void;
}) {
  return (
    <Section testId="selling-subscription" title={words.SUBSCRIPTION_LABEL}>
      <p className="text-sm" data-testid="selling-subscription-price">
        {terms.price === 0n
          ? words.NOT_OFFERED
          : `${words.dollarsOf(terms.price)} every 30 days`}
      </p>
      <p className="text-xs text-muted-foreground">
        {words.SUBSCRIPTION_MEANING}
      </p>
      <Press
        bindRef={bind("subscription")}
        label={words.SUBSCRIPTION_BUTTON}
        onPress={onChange}
        testId="selling-subscription-change"
      />
    </Section>
  );
}

export function BackersSection({
  on,
  bind,
  onChange,
}: {
  on: boolean;
  bind: Bind;
  onChange: () => void;
}) {
  return (
    <Section testId="selling-backers" title={words.BACKERS_TITLE}>
      <p className="text-sm" data-testid="selling-backers-state">
        {on ? words.BACKERS_ON : words.BACKERS_OFF}
      </p>
      <Press
        bindRef={bind("backers")}
        label={on ? words.BACKERS_TURN_OFF : words.BACKERS_TURN_ON}
        onPress={onChange}
        testId="selling-backers-change"
      />
    </Section>
  );
}

export function PayoutSection({
  where,
  note,
  pairOnly,
  bind,
  onChange,
}: {
  where: string;
  note: string | null;
  /** Two people run the project: the pot only, so there is nothing to change. */
  pairOnly: boolean;
  bind: Bind;
  onChange: () => void;
}) {
  return (
    <Section testId="selling-payout" title={words.PAYOUT_TITLE}>
      <p className="text-sm" data-testid="selling-payout-now">
        {where}
      </p>
      {note ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="selling-payout-note"
        >
          {note}
        </p>
      ) : null}
      {pairOnly ? (
        <p className="text-sm text-muted-foreground">{words.PAIR_PAYOUT}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{words.PAYOUT_NOTICE}</p>
          <Press
            bindRef={bind("payout")}
            label={words.PAYOUT_BUTTON}
            onPress={onChange}
            testId="selling-payout-change"
          />
        </>
      )}
    </Section>
  );
}

export function EarningsSection({
  view,
  bind,
  onSend,
}: {
  view: EarningsView;
  bind: Bind;
  onSend: () => void;
}) {
  const why = useId();
  return (
    <Section testId="selling-earnings" title={words.EARNINGS_TITLE}>
      <p className="text-sm font-semibold" data-testid="selling-earned">
        {view.line}
      </p>
      <p className="text-sm">{view.where}</p>
      {view.note ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="selling-earnings-note"
        >
          {view.note}
        </p>
      ) : null}
      {view.send.ok ? null : (
        <p className="text-sm" data-testid="selling-send-why" id={why}>
          {view.send.reason}
        </p>
      )}
      <Press
        bindRef={bind("send")}
        describedBy={view.send.ok ? undefined : why}
        label={words.SEND_NOW}
        off={!view.send.ok}
        onPress={onSend}
        testId="selling-send"
        variant="default"
      />
    </Section>
  );
}
