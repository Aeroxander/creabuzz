/**
 * "Where sales money goes" on the Selling card: the project's pot (the default) or one address, with the 7 days' notice
 * said before the press and the date once a change waits. The pot is where the money belongs to the project's backers; an
 * address is cash at once and no backer share. Only the person who runs the project alone is offered this (a project run by
 * two people uses the pot). What it shows and sends is `lib/selling-view.ts` and `lib/selling-send.ts`.
 */

import {
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import type { SellCtx } from "../lib/selling-ctx";
import { payoutStep } from "../lib/selling-send";
import {
  noticeDate,
  PAYOUT_NOTICE_SECONDS,
  type PayoutDraft,
  payoutChangeOf,
  payoutDraftOf,
} from "../lib/selling-view";
import * as words from "../lib/selling-words";
import { Group } from "./FormBits";
import { StepDialog } from "./StepDialog";
import { Input } from "@/shared/ui/input";

export function PayoutDialog({
  ctx,
  open,
  onClose,
  returnFocus,
  excluded,
}: {
  ctx: SellCtx;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** Addresses that cannot receive the money: the sales contract and the dollar. */
  excluded: readonly (string | null)[];
}) {
  const earnings = ctx.read.earnings;
  const [draft, setDraft] = useState<PayoutDraft>(payoutDraftOf(ctx.route));
  const [typed, setTyped] = useState(false);
  const startRef = useRef(payoutDraftOf(ctx.route));
  startRef.current = payoutDraftOf(ctx.route);
  useEffect(() => {
    if (open) {
      setDraft(startRef.current);
      setTyped(false);
    }
  }, [open]);
  const name = useId();
  const addressId = useId();
  const errorId = useId();
  const change = payoutChangeOf(
    draft,
    { route: ctx.route, pending: earnings.pending !== null },
    excluded,
  );
  const step = useMemo(
    () =>
      change.ok && !change.same
        ? payoutStep(ctx.env, { shown: earnings, to: change.to })
        : null,
    [ctx.env, earnings, change],
  );
  const date = noticeDate(ctx.env.now(), PAYOUT_NOTICE_SECONDS);
  const error = typed && !change.ok ? change.problem : null;
  return (
    <StepDialog
      confirm="Ask for this change"
      ctx={ctx}
      description={words.PAYOUT_DESCRIPTION}
      done={`Done. The change takes effect on ${date}. ${words.PAYOUT_PENDING_AGAIN}`}
      onClose={onClose}
      open={open}
      returnFocus={returnFocus}
      step={step}
      testId="payout-dialog"
      title={words.PAYOUT_DIALOG_TITLE}
    >
      <Group legend={words.PAYOUT_ROUTE_LEGEND}>
        <label className="flex items-start gap-2 text-sm">
          <input
            checked={draft.route === "pot"}
            className="mt-0.5 size-4 max-sm:size-5"
            data-testid="payout-route-pot"
            name={name}
            onChange={() => {
              setTyped(true);
              setDraft((d) => ({ ...d, route: "pot" }));
            }}
            type="radio"
          />
          <span>
            {words.POT_ROUTE}
            <span className="block text-xs text-muted-foreground">
              {words.POT_ROUTE_HELP}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            checked={draft.route === "address"}
            className="mt-0.5 size-4 max-sm:size-5"
            data-testid="payout-route-address"
            name={name}
            onChange={() => {
              setTyped(true);
              setDraft((d) => ({ ...d, route: "address" }));
            }}
            type="radio"
          />
          <span>
            {words.ADDRESS_ROUTE}
            <span className="block text-xs text-muted-foreground">
              {words.ADDRESS_ROUTE_HELP}
            </span>
          </span>
        </label>
      </Group>
      {draft.route === "address" ? (
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium" htmlFor={addressId}>
            {words.ADDRESS_LABEL}
          </label>
          <Input
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            className="max-sm:h-11"
            data-testid="payout-address"
            id={addressId}
            onChange={(event) => {
              setTyped(true);
              setDraft((d) => ({ ...d, address: event.target.value }));
            }}
            spellCheck={false}
            value={draft.address}
          />
          {error ? (
            <p
              className="text-sm text-destructive"
              data-testid="payout-address-error"
              id={errorId}
            >
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="text-sm" data-testid="payout-notice">
        {words.PAYOUT_NOTICE}
      </p>
      {change.ok && change.same ? (
        <p className="text-sm text-muted-foreground" data-testid="payout-same">
          {words.NOTHING_TO_CHANGE}
        </p>
      ) : null}
    </StepDialog>
  );
}
