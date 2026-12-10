/**
 * The grants the wallet has and the payments made under them, read from the network only (never from this browser's memory).
 * A read that failed says so, with Try again, and is never shown as "no grants" or "no payments". A grant that is still
 * live can be taken back here; the take-back of every grant is in `TakeSection`, which needs no history.
 */

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";

import { focusLost } from "../../pot/lib/read-failure";
import { pqProblem } from "../lib/pq-problem";
import { PotDialog } from "../../pot/ui/PotDialog";
import type { PotReady } from "../../pot/ui/PotGate";
import { type GrantItem, listView } from "../lib/grant-view";
import { LIST_WORDS, SECTION, TAKE_WORDS } from "../lib/pq-card-words";
import { revokeBuild } from "../lib/pq-steps";
import type { AgentCtx } from "../use-agent-wallet";
import { ReadFailed, returnTo } from "./ui-bits";

export function GrantsList({
  ctx,
  ready,
  account,
}: {
  ctx: AgentCtx;
  ready: PotReady;
  account: string;
}) {
  const { pq, numbers, deps, history } = ctx;
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [taking, setTaking] = useState<GrantItem | null>(null);
  const view = listView({
    read: history ?? undefined,
    failed: ctx.historyFailed,
    names: ctx.names,
    times: history?.times ?? new Map(),
  });
  // The press that opened the dialog, kept after the dialog closed so focus can go back to it while it is still there.
  const opener = useRef("");
  if (taking) opener.current = `${id}-take-${taking.id}`;
  // A grant that was taken back loses its press when the list is read again, after the dialog gave focus back to it:
  // focus then goes to the list's heading, not lost on the page.
  const tookBack = useRef(false);
  useEffect(() => {
    if (!tookBack.current || taking) return;
    if (document.getElementById(opener.current)) return;
    tookBack.current = false;
    if (focusLost(document.activeElement, document.body))
      heading.current?.focus();
  });
  const stepWallet = ctx.stepWalletFor(account);
  const build =
    taking && deps && stepWallet
      ? revokeBuild(deps, stepWallet, taking.id)
      : null;
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2"
      data-testid="agent-list"
    >
      <h4
        className="text-sm font-semibold outline-none"
        id={`${id}-title`}
        ref={heading}
        tabIndex={-1}
      >
        {SECTION.grants}
      </h4>
      {view.kind === "reading" ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-list-reading"
          role="status"
        >
          {LIST_WORDS.reading}
        </p>
      ) : view.kind === "failed" ? (
        <ReadFailed
          retry={ctx.historyRetry}
          testId="agent-list-failed"
          words={view.words}
        />
      ) : (
        <>
          {view.capped ? (
            <p className="text-sm" data-testid="agent-list-capped">
              {view.capped}
            </p>
          ) : null}
          {view.grants.length === 0 ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid="agent-list-no-grants"
            >
              {LIST_WORDS.noGrants}
            </p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="agent-grants">
              {view.grants.map((grant) => (
                <li
                  className="flex flex-col gap-1 rounded-md border border-border p-2"
                  data-testid="agent-grant-row"
                  key={grant.id}
                >
                  <span className="text-sm font-medium">{grant.title}</span>
                  <span className="text-sm">
                    {grant.status}. {grant.left}, {grant.perPayment},{" "}
                    {grant.until}.
                  </span>
                  {grant.takeBackOn ? (
                    <Button
                      aria-label={`${TAKE_WORDS.oneTitle}: ${grant.title}`}
                      className="self-start"
                      data-testid="agent-take-back-one"
                      id={`${id}-take-${grant.id}`}
                      onClick={() => setTaking(grant)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      {TAKE_WORDS.oneConfirm}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <h5 className="text-sm font-medium">{LIST_WORDS.paymentsHeading}</h5>
          {view.payments.length === 0 ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid="agent-list-no-payments"
            >
              {LIST_WORDS.noPayments}
            </p>
          ) : (
            <ul className="flex flex-col gap-1" data-testid="agent-payments">
              {view.payments.map((payment) => (
                <li
                  className="text-sm"
                  data-testid="agent-payment-row"
                  key={payment.key}
                >
                  {payment.amount} {LIST_WORDS.paidTo(payment.to)},{" "}
                  {payment.when}
                  {" ("}
                  {payment.grant}
                  {")"}
                </li>
              ))}
            </ul>
          )}
          {view.morePayments > 0 ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid="agent-payments-more"
            >
              {LIST_WORDS.morePayments(view.morePayments)}
            </p>
          ) : null}
        </>
      )}
      <PotDialog
        account={ready.address}
        action={`pq-revoke:${pq.chainId}:${account}:${taking?.id ?? "none"}`}
        build={build}
        chainId={pq.chainId}
        confirmLabel={TAKE_WORDS.oneConfirm}
        description={taking ? taking.title : undefined}
        done={TAKE_WORDS.doneOne}
        lookLabel={TAKE_WORDS.lookLabel}
        onClose={() => setTaking(null)}
        onLanded={() => {
          tookBack.current = true;
        }}
        open={taking !== null}
        playMoney={numbers.playMoney}
        explain={pqProblem}
        problemAction="pair"
        returnFocus={returnTo(opener, heading)}
        testId="agent-take-back-dialog"
        title={TAKE_WORDS.oneTitle}
        wallet={ready.wallet}
      >
        <p className="text-sm" data-testid="agent-take-back-sentence">
          {TAKE_WORDS.oneSentence}
        </p>
      </PotDialog>
    </section>
  );
}
