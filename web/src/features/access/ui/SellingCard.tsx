/**
 * The creator's Selling card on a project's page: the posts for sale with their prices and whether backers watch them free,
 * the three passes, the monthly subscription, backers, where sales money goes, the changes that wait for their date, and the
 * earnings with "Send now". Every figure is read from the sales contract (`readSelling` in core); every change is one press
 * in the shared money dialog (one wallet confirm), checked again right before it is sent. Shown only to the account that
 * runs the project, or to one of the two people who run it together (who may only make the changes the contract lets one of
 * two make at once; the rest wait 14 days). A build that names no sales contract draws nothing.
 *
 * Loaded only when the project's page asks for it (`ProjectPotCard`), so a page that never sells never loads the code.
 * What it shows is `lib/selling-view.ts` and `lib/selling-words.ts`; what it sends is `lib/selling-send.ts`.
 */

import type { MoneyTarget } from "@creaton/core/pot/holding/target.ts";
import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { PLAY_MONEY_WORDS } from "@creaton/core/pot/record/pot-words.ts";
import { runnerRole } from "@creaton/core/pot/runner/runner.ts";
import { readSelling } from "@creaton/core/storage/access-selling-read.ts";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useMemo, useRef, useState } from "react";

import { potRead } from "@/features/pot/lib/pot-read";
import { focusLost } from "@/features/pot/lib/read-failure";
import { PotGate, type PotReady } from "@/features/pot/ui/PotGate";
import {
  useFocusAfterRetry,
  useReadRetry,
} from "@/features/pot/use-read-retry";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";

import { accessSalesNetwork } from "../lib/access-network";
import type { SellCtx } from "../lib/selling-ctx";
import {
  applyPayoutStep,
  applyQueuedStep,
  backersStep,
  cancelQueuedStep,
  claimStep,
  subscriptionStep,
  type SellingEnv,
} from "../lib/selling-send";
import {
  earningsView,
  forSaleLine,
  type PendingRow,
  pendingRows,
  postRows,
  routeOf,
} from "../lib/selling-view";
import * as words from "../lib/selling-words";
import { EditPostDialog } from "./EditPostDialog";
import { PayoutDialog } from "./PayoutDialog";
import { PassesDialog, SubscriptionDialog } from "./PriceDialog";
import {
  BackersSection,
  EarningsSection,
  PassesSection,
  PayoutSection,
  PendingSection,
  PostsSection,
  SubscriptionSection,
} from "./SellingSections";
import { StepDialog } from "./StepDialog";
import { useKeepFocus } from "./use-keep-focus";

/** The card's heading: where focus goes when what had it is gone. */
export const SELLING_HEADING_ID = "selling-heading";

type Which =
  | { kind: "post"; number: number }
  | {
      kind:
        | "passes"
        | "subscription"
        | "backers"
        | "payout"
        | "payout-apply"
        | "send"
        | "queued-cancel"
        | "queued-apply"
        | "rise-keep";
    };

function SellingFor({
  numbers,
  target,
  ready,
  sales,
}: {
  numbers: ProjectNumbers;
  target: MoneyTarget;
  ready: PotReady;
  sales: string;
}) {
  const role = runnerRole(numbers, ready.address);
  const seller = role.kind === "alone" || role.kind === "signer";
  const heading = useRef<HTMLHeadingElement>(null);
  const buttons = useRef(new Map<string, HTMLElement>());
  const [which, setWhich] = useState<Which | null>(null);
  const [open, setOpen] = useState(false);
  const key = [
    "pot",
    "selling",
    sales,
    target.key,
    ready.address.toLowerCase(),
  ];
  const reading = useQuery({
    queryKey: key,
    enabled: seller,
    staleTime: 10_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      readSelling(potRead(), {
        access: sales,
        plan: target.key,
        treasury: numbers.contracts.treasury,
      }),
  });
  const retry = useReadRetry(reading, key);
  const failed = retry.error !== null;
  useFocusAfterRetry(failed, retry, () => heading.current);
  const sellerRole = role.kind === "signer" ? "signer" : "alone";
  const env: SellingEnv = useMemo(
    () => ({
      read: potRead(),
      access: sales,
      plan: target.key,
      treasury: numbers.contracts.treasury,
      account: ready.address,
      role: sellerRole,
      now: () => Math.floor(Date.now() / 1000),
    }),
    [sales, target.key, numbers.contracts.treasury, ready.address, sellerRole],
  );

  // A press that landed makes the card read again, which can replace the button the dialog gives focus back to: once that read
  // is drawn, focus that was lost goes to the card's heading.
  const keepFocus = useKeepFocus([["pot"]], () => heading.current);

  if (!seller) return null;

  const bind = (name: string) => (el: HTMLElement | null) => {
    if (el) buttons.current.set(name, el);
    else buttons.current.delete(name);
  };
  /** Where focus goes when a dialog closes: the press that opened it, else the card's heading (the press may be gone). */
  const returnTo = (name: string): RefObject<HTMLElement | null> => ({
    get current() {
      return buttons.current.get(name) ?? heading.current;
    },
  });
  const show = (next: Which) => {
    setWhich(next);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    keepFocus();
  };

  const read = reading.data;
  const now = Math.floor(Date.now() / 1000);
  const ctx: SellCtx | null =
    read === undefined
      ? null
      : {
          ready,
          numbers,
          target,
          env,
          read,
          route: routeOf(read.earnings).route,
          backers: numbers.shares.backers > 0n,
        };
  const pending = read
    ? pendingRows(read, { role: sellerRole, account: ready.address, now })
    : [];
  const earnings =
    read && ctx ? earningsView(read.earnings, ctx.backers) : null;
  const pairOnly = sellerRole === "signer";

  return (
    <Card
      aria-labelledby={SELLING_HEADING_ID}
      className="flex flex-col gap-4 p-4"
      data-testid="selling-card"
      role="region"
    >
      {/* Focusable from code only: where focus goes when a press it came from is gone. */}
      <h2
        className="text-base font-semibold outline-none"
        id={SELLING_HEADING_ID}
        ref={heading}
        tabIndex={-1}
      >
        {words.SELLING_TITLE}
      </h2>
      <p className="text-sm">{words.SELLING_MEANING}</p>
      {mustSayPlayMoney(target.playMoney) ? (
        <p className="text-sm text-muted-foreground">{PLAY_MONEY_WORDS}</p>
      ) : null}
      {pairOnly ? (
        <p className="text-sm" data-testid="selling-pair-note">
          {words.PAIR_NOTE}
        </p>
      ) : null}
      {failed ? (
        <div className="flex flex-col gap-2" data-testid="selling-read-failed">
          <p className="text-sm" role="alert">
            {words.SELLING_UNREAD}
          </p>
          <Button
            className="self-start"
            data-testid="selling-read-again"
            onClick={retry.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            {words.STEP_AGAIN}
          </Button>
        </div>
      ) : !read || !ctx || !earnings ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="selling-reading"
          role="status"
        >
          {words.SELLING_READING}
        </p>
      ) : (
        <>
          {read.paused ? (
            <p className="text-sm" data-testid="selling-paused" role="status">
              {words.SELLING_PAUSED}
            </p>
          ) : null}
          {read.split.pendingAt > 0 ? (
            <p className="text-sm" data-testid="selling-split-changes">
              {words.splitChanges(
                new Date(read.split.pendingAt * 1000).toLocaleDateString(
                  "en-GB",
                  { day: "numeric", month: "short" },
                ),
              )}
            </p>
          ) : null}
          <PendingSection
            bind={bind}
            onApply={(row) =>
              show({
                kind: row.key === "payout" ? "payout-apply" : "queued-apply",
              })
            }
            onCancel={(row: PendingRow) =>
              show({ kind: row.key === "rise" ? "rise-keep" : "queued-cancel" })
            }
            rows={pending}
          />
          <PostsSection
            bind={bind}
            count={read.posts.count}
            line={forSaleLine(read.posts.items, read.posts.count)}
            onEdit={(number) => show({ kind: "post", number })}
            rows={postRows(read.posts.items)}
          />
          <PassesSection
            bind={bind}
            onChange={() => show({ kind: "passes" })}
            passes={read.passes}
          />
          <SubscriptionSection
            bind={bind}
            onChange={() => show({ kind: "subscription" })}
            terms={read.subscription}
          />
          <BackersSection
            bind={bind}
            on={read.periodBackersFree}
            onChange={() => show({ kind: "backers" })}
          />
          <PayoutSection
            bind={bind}
            note={null}
            onChange={() => show({ kind: "payout" })}
            pairOnly={pairOnly}
            where={earnings.where}
          />
          <EarningsSection
            bind={bind}
            onSend={() => show({ kind: "send" })}
            view={earnings}
          />
        </>
      )}
      {ctx && which ? (
        <Dialogs
          close={close}
          ctx={ctx}
          open={open}
          returnTo={returnTo}
          sales={sales}
          which={which}
        />
      ) : null}
    </Card>
  );
}

/** The one dialog that was asked for, kept after it closes so it can finish closing. */
function Dialogs({
  ctx,
  which,
  open,
  close,
  returnTo,
  sales,
}: {
  ctx: SellCtx;
  which: Which;
  open: boolean;
  close: () => void;
  returnTo: (name: string) => RefObject<HTMLElement | null>;
  sales: string;
}) {
  const { read, env } = ctx;
  const split = read.split.current;
  const common = { ctx, open, onClose: close };
  switch (which.kind) {
    case "post":
      return (
        <EditPostDialog
          {...common}
          item={read.posts.items.find((i) => i.number === which.number) ?? null}
          returnFocus={returnTo(`post-${which.number}`)}
        />
      );
    case "passes":
      return <PassesDialog {...common} returnFocus={returnTo("passes")} />;
    case "subscription":
      return (
        <SubscriptionDialog
          {...common}
          returnFocus={returnTo("subscription")}
        />
      );
    case "payout":
      return (
        <PayoutDialog
          {...common}
          excluded={[sales, ctx.target.dollar]}
          returnFocus={returnTo("payout")}
        />
      );
    case "backers": {
      const on = !read.periodBackersFree;
      return (
        <StepDialog
          {...common}
          confirm={on ? words.BACKERS_TURN_ON : words.BACKERS_TURN_OFF}
          description={words.BACKERS_DESCRIPTION}
          done="Saved."
          returnFocus={returnTo("backers")}
          step={backersStep(env, { shown: read.periodBackersFree, on })}
          testId="backers-dialog"
          title={words.BACKERS_DIALOG_TITLE}
        >
          <p className="text-sm">{on ? words.BACKERS_ON : words.BACKERS_OFF}</p>
        </StepDialog>
      );
    }
    case "send": {
      const view = earningsView(read.earnings, ctx.backers);
      return (
        <StepDialog
          {...common}
          confirm={words.SEND_NOW}
          description={words.SEND_DESCRIPTION}
          done={words.SENT_NOTE}
          movesPot={ctx.route.kind === "pot"}
          returnFocus={returnTo("send")}
          step={
            view.send.ok
              ? claimStep(env, { shown: read.earnings, backers: ctx.backers })
              : null
          }
          testId="send-dialog"
          title={words.SEND_TITLE}
        >
          <p className="text-sm">{view.line}</p>
          <p className="text-sm">{view.where}</p>
          {view.send.ok ? null : (
            <p className="text-sm" role="status">
              {view.send.reason}
            </p>
          )}
        </StepDialog>
      );
    }
    case "payout-apply":
      return (
        <StepDialog
          {...common}
          confirm={words.PAYOUT_APPLY_BUTTON}
          description={words.PAYOUT_DESCRIPTION}
          done="Done. Sales money now goes where you chose."
          returnFocus={returnTo("pending-apply-payout")}
          step={
            read.earnings.pending
              ? applyPayoutStep(env, { shown: read.earnings })
              : null
          }
          testId="payout-apply-dialog"
          title={words.PAYOUT_APPLY_TITLE}
        >
          <p className="text-sm">
            {read.earnings.pending
              ? words.payoutPending(
                  read.earnings.pending.to ===
                    "0x0000000000000000000000000000000000000000"
                    ? null
                    : read.earnings.pending.to,
                  new Date(
                    read.earnings.pending.effectiveAt * 1000,
                  ).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                  }),
                )
              : words.NOTHING_TO_CHANGE}
          </p>
        </StepDialog>
      );
    case "queued-cancel":
    case "queued-apply": {
      const cancel = which.kind === "queued-cancel";
      const row = pendingRows(read, {
        role: env.role,
        account: env.account,
        now: env.now(),
      }).find((r) => r.key === "queued");
      const shown = read.queued;
      return (
        <StepDialog
          {...common}
          confirm={
            cancel ? words.CANCEL_CHANGE_BUTTON : words.APPLY_CHANGE_BUTTON
          }
          description={words.PENDING_TITLE}
          done={
            cancel
              ? "Done. The change was cancelled."
              : "Done. The change is in force."
          }
          returnFocus={returnTo(
            cancel ? "pending-cancel-queued" : "pending-apply-queued",
          )}
          step={
            shown
              ? cancel
                ? cancelQueuedStep(env, { shown })
                : applyQueuedStep(env, { shown })
              : null
          }
          testId="queued-dialog"
          title={
            cancel ? words.CANCEL_CHANGE_BUTTON : words.APPLY_CHANGE_BUTTON
          }
        >
          <p className="text-sm">{row?.text ?? words.NOTHING_TO_CHANGE}</p>
        </StepDialog>
      );
    }
    case "rise-keep": {
      const terms = read.subscription;
      return (
        <StepDialog
          {...common}
          confirm={words.CANCEL_RISE_BUTTON}
          description={words.SUBSCRIPTION_DESCRIPTION}
          done="Saved. The rise is cancelled."
          returnFocus={returnTo("pending-cancel-rise")}
          step={
            terms.pending !== 0n
              ? subscriptionStep(env, {
                  shown: terms,
                  price: terms.price,
                  split,
                })
              : null
          }
          testId="rise-dialog"
          title={words.CANCEL_RISE_BUTTON}
        >
          <p className="text-sm">{words.cancelRiseLine(terms.price)}</p>
        </StepDialog>
      );
    }
  }
}

/** "Selling" on a project's page, behind a quiet wallet gate: the Money card is the one that says what is missing. */
export function SellingCard({
  numbers,
  target,
}: {
  numbers: ProjectNumbers;
  target: MoneyTarget;
}) {
  const sales = accessSalesNetwork();
  if (!sales || sales.chainId !== target.chainId) return null;
  return (
    <PotGate chainId={target.chainId} quiet what="sell on this project">
      {(ready) => (
        <SellingFor
          numbers={numbers}
          ready={ready}
          sales={sales.sales}
          target={target}
        />
      )}
    </PotGate>
  );
}

/** Whether focus was lost with a press that went away: exported for the card's tests of focus. */
export { focusLost };
