/**
 * The buy sheet (docs/next-version/ACCESS-AND-PAYMENTS.md 4.2): one sheet for a locked post, in the shared money dialog. It
 * shows what is on offer with each price, where the dollars go, what the wallet holds and what is allowed, and one press that
 * sends the two calls (let the shop take the dollars, then pay) with one wallet confirm. The same sheet gives it to someone
 * else: a switch reveals the receiver's address (checked for a contract that cannot sign) and, for a subscription, the months.
 * What it shows is `lib/buy-view.ts`, what it sends and checks is `lib/buy-send.ts`, and every sentence is `lib/buy-words.ts`
 * or the sales contract's copy module.
 *
 * Loaded only when a locked post is shown to a build that sells (`BuyMount`), so a page that never sells never loads it.
 */

import { readBuyer } from "@creaton/core/storage/access-buy-read.ts";
import { useQuery } from "@tanstack/react-query";
import {
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { potRead } from "@/features/pot/lib/pot-read";
import type { PotReady } from "@/features/pot/ui/PotGate";
import { PotDialog } from "@/features/pot/ui/PotDialog";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import {
  approvalWords,
  type BuyShown,
  buyStep,
  explainBuy,
} from "../lib/buy-send";
import {
  type BuyOption,
  buyOptions,
  giftTarget,
  heldLines,
  inTheWay,
  monthChoices,
  mustSign,
  splitRows,
  tooFarAhead,
  totalOf,
  untilLine,
  withMonths,
} from "../lib/buy-view";
import * as words from "../lib/buy-words";
import { lookAtReceiver } from "../lib/gift-check";
import { STEP_LOOK } from "../lib/selling-words";
import type { FeeTable } from "../lib/selling-view";
import { FeeTableView, Group } from "./FormBits";

/** What a press of the sheet buys: the project (its key) and, for a post, its number; null for a pass or a subscription only. */
export interface BuyFor {
  plan: string;
  number: number | null;
}

export function BuySheet({
  ready,
  chainId,
  sales,
  dollar,
  target,
  open,
  onClose,
  returnFocus,
  onPaid,
  needsKey,
}: {
  ready: PotReady;
  chainId: number;
  /** The sales contract's address. */
  sales: string;
  /** The dollar's address. */
  dollar: string;
  target: BuyFor;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  /** The purchase landed (the chain shows it) and the sheet was closed: the page asks for the key. */
  onPaid: () => void;
  /**
   * The page asks for the key of a post once the sheet closes (the lock note's Buy), so an account that cannot sign the
   * request is told before it pays. False from the library: a pass, a subscription or a gift needs no signature at press time.
   */
  needsKey: boolean;
}) {
  const account = ready.address;
  const { plan, number } = target;
  // The page asks for the key only once the sheet is closed, so the sheet's own "Paid" note is read before it goes.
  const paid = useRef(false);
  const close = () => {
    onClose();
    if (paid.current) {
      paid.current = false;
      onPaid();
    }
  };
  const key = ["access", "buy", sales, plan, number, account.toLowerCase()];
  const reading = useQuery({
    queryKey: key,
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnMount: "always",
    queryFn: () =>
      readBuyer(potRead(), {
        access: sales,
        plan,
        user: account,
        dollar,
        ...(number === null ? {} : { number }),
      }),
  });
  const read = reading.data ?? null;
  const now = Math.floor(Date.now() / 1000);

  const [gift, setGift] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [months, setMonths] = useState(1);
  const [addressText, setAddressText] = useState("");
  // A sheet opened again starts again: what was typed for someone else is never left behind.
  useEffect(() => {
    if (open) {
      setGift(false);
      setPick(null);
      setMonths(1);
      setAddressText("");
    }
  }, [open]);

  const options = read ? buyOptions(read, { number, gift, now }) : [];
  const picked: BuyOption | null =
    options.find((option) => option.id === pick) ?? options[0] ?? null;

  const receiver = gift
    ? giftTarget(addressText, account)
    : ({ ok: true, address: account } as const);
  const look = useQuery({
    queryKey: [
      "access",
      "receiver",
      sales,
      plan,
      receiver.ok ? receiver.address : "",
    ],
    enabled: open && gift && receiver.ok,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () =>
      lookAtReceiver(receiver.ok ? receiver.address : account, {
        access: sales,
        plan,
      }),
  });

  // The receiver's paid time sets where months count from and how many fit inside a year (the contract counts from the later
  // of it and now, and refuses an end more than a year ahead): their own for oneself, the one just read for a gift.
  const paidBefore = gift
    ? (look.data?.paidUntil ?? 0)
    : (read?.subscription.paidUntil ?? 0);
  const monthList = monthChoices(paidBefore, now);
  const monthsNow = Math.max(1, Math.min(months, monthList.length));
  const choice = picked ? withMonths(picked.choice, monthsNow) : null;
  const total = picked && choice ? totalOf(picked, choice) : 0n;
  const farAhead = choice ? tooFarAhead(choice, paidBefore, now) : null;
  const until =
    choice && !farAhead && (!gift || look.data)
      ? untilLine(choice, paidBefore, now, gift)
      : null;

  const wayBlocked =
    (read && picked ? inTheWay(read, total) : null) ??
    (read?.paused ? null : farAhead);
  // The page asks for the key of a post after it is bought: an account that cannot sign that request is told before it
  // pays, never after. A gift, a pass or a subscription bought from the library never asks for one.
  const canSign = typeof ready.wallet.signMessage === "function";
  const signFine = !mustSign({ needsKey, gift }) || canSign;
  const shown: BuyShown | null =
    read && picked && choice && receiver.ok && !wayBlocked && signFine
      ? !gift || (look.data && look.data.can === "yes")
        ? {
            choice,
            to: receiver.address,
            price: picked.price,
            split: read.split.current,
            balance: read.balance,
            allowance: read.allowance,
            paidBefore,
          }
        : null
      : null;
  // The press is rebuilt only when what it is made from changed, so the dialog is not handed a new press on every draw.
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const stepKey = shown
    ? [
        JSON.stringify(shown.choice),
        shown.to,
        shown.price,
        shown.balance,
        shown.allowance,
        shown.paidBefore,
        shown.split.platformBps,
        shown.split.keyBps,
        shown.split.storageBps,
      ].join("|")
    : null;
  const step = useMemo(
    () =>
      stepKey !== null && shownRef.current
        ? buyStep(
            {
              read: potRead(),
              access: sales,
              dollar,
              plan,
              account,
              now: () => Math.floor(Date.now() / 1000),
            },
            shownRef.current,
          )
        : null,
    [stepKey, sales, dollar, plan, account],
  );

  const table: FeeTable | null =
    read && picked && total > 0n
      ? {
          caption: words.splitCaption(total),
          head: [...words.SPLIT_HEAD],
          rows: [
            ...splitRows(total, read.split.current, read.payout).map((row) => ({
              label: row.label,
              cells: [words.priceText(row.amount)],
            })),
            { label: words.SPLIT_TOTAL, cells: [words.priceText(total)] },
          ],
        }
      : null;

  const addressId = useId();
  const addressNote = gift
    ? receiver.ok
      ? look.isError
        ? words.GIFT_CHECK_FAILED
        : look.data?.can === "no"
          ? words.GIFT_UNSURE
          : look.isFetching || !look.data
            ? words.GIFT_CHECKING
            : null
      : receiver.problem
    : null;
  const addressBad =
    gift &&
    (receiver.ok
      ? look.data?.can === "no" || look.isError
      : receiver.problem !== null);
  const done = gift
    ? words.DONE_GIFT
    : choice?.kind === "subscribe"
      ? words.DONE_SUBSCRIBE
      : choice?.kind === "pass"
        ? words.DONE_PASS
        : words.DONE_POST;
  const owned = read && !picked && read.post && read.post.why.reason !== "none";
  const heading = gift ? words.GIFT_TITLE : words.buyTitle();

  return (
    <PotDialog
      account={account}
      action={step?.action ?? `buy:idle:${plan}`}
      calls={step?.calls ?? null}
      chainId={chainId}
      confirmLabel={gift ? words.GIFT_PAY_LABEL(total) : words.payLabel(total)}
      description={gift ? words.GIFT_DESCRIPTION : words.BUY_DESCRIPTION}
      detail={step?.detail}
      done={done}
      explain={explainBuy(shown)}
      landed={step?.landed}
      lookLabel={STEP_LOOK}
      onClose={close}
      onLanded={() => {
        paid.current = true;
      }}
      open={open}
      playMoney
      problemAction="buy"
      recheck={step?.recheck}
      returnFocus={returnFocus}
      testId="buy-sheet"
      title={heading}
      verify={step?.verify}
      wallet={ready.wallet}
    >
      {reading.isPending ? (
        <p className="text-sm" data-testid="buy-reading" role="status">
          {words.READING}
        </p>
      ) : reading.isError || !read ? (
        <div
          className="flex flex-col gap-2"
          data-testid="buy-unread"
          role="alert"
        >
          <p className="text-sm">{words.UNREAD}</p>
          <Button
            onClick={() => void reading.refetch()}
            type="button"
            variant="outline"
          >
            {words.KEY_TRY_AGAIN}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {read.paused ? (
            <p className="text-sm" data-testid="buy-paused" role="status">
              {words.PAUSED}
            </p>
          ) : null}
          {heldLines(read, now).map((line) => (
            <p className="text-sm text-muted-foreground" key={line}>
              {line}
            </p>
          ))}
          {owned ? (
            <div className="flex flex-col gap-2" data-testid="buy-owned">
              <p className="text-sm" role="status">
                {words.alreadyHave}
              </p>
              <Button
                onClick={() => {
                  paid.current = true;
                  close();
                }}
                type="button"
              >
                {words.WATCH_NOW}
              </Button>
            </div>
          ) : !picked ? (
            <p className="text-sm" data-testid="buy-nothing" role="status">
              {words.NOTHING_TO_BUY}
            </p>
          ) : (
            <>
              <Group legend={words.OPTIONS_LEGEND}>
                {options.map((option) => (
                  <label
                    className="flex items-start gap-2 text-sm"
                    key={option.id}
                  >
                    <input
                      checked={picked.id === option.id}
                      className="mt-0.5 size-4 max-sm:size-5"
                      data-testid={`buy-option-${option.id}`}
                      name={`buy-${plan}-${number}`}
                      onChange={() => setPick(option.id)}
                      type="radio"
                    />
                    <span>
                      {option.label}, {words.dollarsOf(option.price)}
                      {option.choice.kind === "months"
                        ? " a month"
                        : option.choice.kind === "subscribe"
                          ? " every 30 days"
                          : ""}
                      <span className="block text-xs text-muted-foreground">
                        {option.meaning}
                      </span>
                    </span>
                  </label>
                ))}
              </Group>
              {read.terms.pending > 0n &&
              read.terms.pendingAt !== 0 &&
              (picked.choice.kind === "subscribe" ||
                picked.choice.kind === "months") ? (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid="buy-rise"
                >
                  {picked.choice.kind === "subscribe"
                    ? words.subscribeRiseAgreeLine(
                        read.terms.price,
                        read.terms.pending,
                        words.accessDay(read.terms.pendingAt),
                      )
                    : words.subscribeRiseLine(
                        read.terms.pending,
                        words.accessDay(read.terms.pendingAt),
                      )}
                </p>
              ) : null}
              <label className="flex items-start gap-2 text-sm">
                <input
                  checked={gift}
                  className="mt-0.5 size-4 max-sm:size-5"
                  data-testid="buy-gift-toggle"
                  onChange={(event) => setGift(event.target.checked)}
                  type="checkbox"
                />
                <span>
                  {words.GIFT_TOGGLE}
                  <span className="block text-xs text-muted-foreground">
                    {words.GIFT_TOGGLE_HELP}
                  </span>
                </span>
              </label>
              {gift ? (
                <div
                  className="flex flex-col gap-2"
                  data-testid="buy-gift-fields"
                >
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium" htmlFor={addressId}>
                      {words.GIFT_ADDRESS_LABEL}
                    </label>
                    <Input
                      aria-describedby={`${addressId}-help${addressNote ? ` ${addressId}-note` : ""}`}
                      aria-invalid={addressBad ? true : undefined}
                      autoComplete="off"
                      className="max-sm:h-11"
                      data-testid="buy-gift-address"
                      id={addressId}
                      onChange={(event) => setAddressText(event.target.value)}
                      spellCheck={false}
                      value={addressText}
                    />
                    <p
                      className="text-xs text-muted-foreground"
                      id={`${addressId}-help`}
                    >
                      {words.GIFT_ADDRESS_HELP}
                    </p>
                    {addressNote ? (
                      <p
                        className={
                          addressBad ? "text-sm text-destructive" : "text-sm"
                        }
                        data-testid="buy-gift-note"
                        id={`${addressId}-note`}
                        role={addressBad ? "alert" : "status"}
                      >
                        {addressNote}
                      </p>
                    ) : null}
                  </div>
                  {picked.choice.kind === "months" ? (
                    <div className="flex flex-col gap-1">
                      <label
                        className="text-sm font-medium"
                        htmlFor={`${addressId}-months`}
                      >
                        {words.GIFT_MONTHS_LABEL}
                      </label>
                      <select
                        aria-describedby={`${addressId}-months-help`}
                        className="h-9 rounded-md border border-input bg-background px-2 text-sm max-sm:h-11"
                        data-testid="buy-gift-months"
                        id={`${addressId}-months`}
                        onChange={(event) =>
                          setMonths(Number(event.target.value))
                        }
                        value={monthsNow}
                      >
                        {(monthList.length > 0 ? monthList : [1]).map(
                          (count) => (
                            <option key={count} value={count}>
                              {words.giftMonthsOption(count)}
                            </option>
                          ),
                        )}
                      </select>
                      <p
                        className="text-xs text-muted-foreground"
                        id={`${addressId}-months-help`}
                      >
                        {words.giftMonthsHelp(monthList.length)}
                      </p>
                    </div>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {words.GIFT_NO_RESALE_NOTE}
                  </p>
                </div>
              ) : null}
              {until ? (
                <p className="text-sm" data-testid="buy-until" role="status">
                  {until}
                </p>
              ) : null}
              <FeeTableView table={table} testId="buy-split" />
              <p className="text-sm" data-testid="buy-wallet">
                {words.walletLine(read.balance)}
              </p>
              {shown && step ? (
                <p
                  className="text-xs text-muted-foreground"
                  data-testid="buy-approval"
                >
                  {approvalWords(shown)}
                </p>
              ) : null}
              {signFine ? null : (
                <p
                  className="text-sm text-destructive"
                  data-testid="buy-no-sign"
                  role="alert"
                >
                  {words.NO_SIGN_NOTE}
                </p>
              )}
              {wayBlocked && !read.paused ? (
                <p
                  className="text-sm text-destructive"
                  data-testid="buy-blocked"
                  role="alert"
                >
                  {wayBlocked}
                </p>
              ) : null}
            </>
          )}
        </div>
      )}
    </PotDialog>
  );
}
