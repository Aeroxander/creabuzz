/**
 * "Change pass prices" and "Change monthly price" on the Selling card, in the shared money dialog with one press. Each
 * price field says that an empty field switches the offer off; the table under them shows where each sale goes before it is
 * saved. A monthly price rise says that it takes effect after 14 days and that people already subscribed are not renewed at
 * the higher price unless they open the app and agree; a project run by two people says which changes wait.
 * What it shows and sends is `lib/selling-view.ts` and `lib/selling-send.ts`.
 */

import { type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { SellCtx } from "../lib/selling-ctx";
import { passesStep, subscriptionStep } from "../lib/selling-send";
import {
  feeTable,
  noticeDate,
  PRICE_NOTICE_SECONDS,
  type PassesDraft,
  passesChangeOf,
  passesDraftOf,
  subscriptionChangeOf,
} from "../lib/selling-view";
import * as words from "../lib/selling-words";
import { FeeTableView, MoneyField } from "./FormBits";
import { StepDialog } from "./StepDialog";

type Closed = {
  ctx: SellCtx;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/** The three pass prices. */
export function PassesDialog({ ctx, open, onClose, returnFocus }: Closed) {
  const now = ctx.read.passes;
  const [draft, setDraft] = useState<PassesDraft>(passesDraftOf(now));
  const nowRef = useRef(now);
  nowRef.current = now;
  useEffect(() => {
    if (open) setDraft(passesDraftOf(nowRef.current));
  }, [open]);
  const change = passesChangeOf(draft, now, ctx.env.role);
  const step = useMemo(
    () =>
      change.ok && !change.same
        ? passesStep(ctx.env, {
            shown: now,
            prices: change.prices,
            split: ctx.read.split.current,
          })
        : null,
    [ctx.env, ctx.read.split.current, now, change],
  );
  const table = change.ok
    ? feeTable({
        what: "passes",
        rows: words.PASS_SCOPES.map(({ key, label }) => ({
          label,
          price: change.prices[key],
        })),
        split: ctx.read.split.current,
        route: ctx.route,
      })
    : null;
  const date = noticeDate(ctx.env.now(), PRICE_NOTICE_SECONDS);
  const waiting = change.ok && change.waits;
  return (
    <StepDialog
      confirm={waiting ? "Ask for this change" : "Save the prices"}
      ctx={ctx}
      description={words.PASSES_DESCRIPTION}
      done={
        waiting
          ? `Done. The lower prices take effect on ${date} unless your co-signer cancels them.`
          : "Saved. Passes already bought keep what they cover."
      }
      onClose={onClose}
      open={open}
      returnFocus={returnFocus}
      step={step}
      testId="passes-dialog"
      title={words.PASSES_TITLE}
    >
      {words.PASS_SCOPES.map(({ key, label, meaning }) => (
        <MoneyField
          error={change.ok ? null : (change.problems[key] ?? null)}
          help={`${meaning} ${words.PRICE_EMPTY_HELP}`}
          key={key}
          label={words.passLabel(label)}
          onChange={(text) => setDraft((d) => ({ ...d, [key]: text }))}
          testId={`pass-price-${key}`}
          value={draft[key]}
        />
      ))}
      <FeeTableView table={table} />
      {waiting ? (
        <p className="text-sm" data-testid="passes-waits" role="status">
          {words.pairWait(date)}
        </p>
      ) : null}
      {change.ok && change.same ? (
        <p className="text-sm text-muted-foreground" data-testid="passes-same">
          {words.NOTHING_TO_CHANGE}
        </p>
      ) : null}
    </StepDialog>
  );
}

/** The monthly price. */
export function SubscriptionDialog({
  ctx,
  open,
  onClose,
  returnFocus,
}: Closed) {
  const now = ctx.read.subscription;
  const start = now.price === 0n ? "" : words.priceText(now.price);
  const [text, setText] = useState(start);
  const [typed, setTyped] = useState(false);
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (open) {
      setText(startRef.current);
      setTyped(false);
    }
  }, [open]);
  const change = subscriptionChangeOf(text, now, ctx.env.role);
  const step = useMemo(
    () =>
      change.ok && !change.same
        ? subscriptionStep(ctx.env, {
            shown: now,
            price: change.price,
            split: ctx.read.split.current,
          })
        : null,
    [ctx.env, ctx.read.split.current, now, change],
  );
  const table = change.ok
    ? feeTable({
        what: "the subscription, every 30 days",
        rows: [{ label: words.SUBSCRIPTION_LABEL, price: change.price }],
        split: ctx.read.split.current,
        route: ctx.route,
      })
    : null;
  const waiting = change.ok && change.waits;
  const rise = change.ok && change.rise;
  const date = noticeDate(ctx.env.now(), PRICE_NOTICE_SECONDS);
  return (
    <StepDialog
      confirm={
        waiting
          ? "Ask for this change"
          : rise
            ? "Announce the rise"
            : "Save the price"
      }
      ctx={ctx}
      description={words.SUBSCRIPTION_DESCRIPTION}
      done={
        rise
          ? `Done. The higher price takes effect on ${date}.`
          : waiting
            ? `Done. The change takes effect on ${date} unless your co-signer cancels it.`
            : "Saved."
      }
      onClose={onClose}
      open={open}
      returnFocus={returnFocus}
      step={step}
      testId="subscription-dialog"
      title={words.SUBSCRIPTION_TITLE}
    >
      <MoneyField
        error={typed && !change.ok ? change.problem : null}
        help={`${words.SUBSCRIPTION_MEANING} ${words.PRICE_EMPTY_HELP}`}
        label={words.MONTHLY_LABEL}
        onChange={(value) => {
          setTyped(true);
          setText(value);
        }}
        testId="subscription-price"
        value={text}
      />
      <FeeTableView table={table} />
      {rise ? (
        <div className="flex flex-col gap-1" data-testid="subscription-rise">
          <p className="text-sm">{words.riseTakesEffect(date)}</p>
          <p className="text-sm">{words.RISE_RENEWAL_NOTE}</p>
        </div>
      ) : null}
      {change.ok && change.replacesRise === "replaces" ? (
        <p className="text-sm" data-testid="subscription-replaces">
          {words.REPLACES_RISE}
        </p>
      ) : null}
      {change.ok && change.replacesRise === "cancels" ? (
        <p className="text-sm" data-testid="subscription-cancels">
          {words.cancelRiseLine(change.price)}
        </p>
      ) : null}
      {waiting ? (
        <p className="text-sm" data-testid="subscription-waits" role="status">
          {words.pairWait(date)}
        </p>
      ) : null}
      {change.ok && change.same ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="subscription-same"
        >
          {words.NOTHING_TO_CHANGE}
        </p>
      ) : null}
    </StepDialog>
  );
}
