/**
 * What a creator fills in to sell the private video they are about to add: the price to watch, whether the people who back the
 * project watch it free, and (before anything is paid for) where the money of a sale goes. An empty price keeps today's way: the
 * video is only for the people who back the creator. Anything typed puts the video up for sale when the post is sent, for the
 * project chosen here, from the wallet this page is connected to.
 *
 * Loaded only when a private video is chosen on a build that sells (`PrivateChoice`). It reads the project's record and the
 * shop's shares and hands the draft what a sale needs (`controls.setSale`): nothing is set while the person cannot sell (no
 * project, one of two people who run it, no wallet connected, shares not read yet), and the sentence says why.
 */

import { recordFitsBuild } from "@creaton/core/pot/build-fit.ts";
import { runnerRole } from "@creaton/core/pot/runner/runner.ts";
import { readEarnings, readSplit } from "@creaton/core/storage/access-read.ts";
import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";
import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";

import {
  type SoldNetwork,
  soldNetwork,
} from "@/features/access/lib/access-network";
import {
  feeTable,
  routeOf,
  splitChangeNote,
  typedPrice,
} from "@/features/access/lib/selling-view";
import { POSTS_PRICE_NOTE } from "@/features/access/lib/selling-words";
import { FeeTableView, MoneyField } from "@/features/access/ui/FormBits";
import type { LaunchRecord } from "@/features/launchpad/models";
import { useProjectPot } from "@/features/launchpad/use-project-pot";
import { potNetwork } from "@/features/pot/lib/pot-network";
import { potRead } from "@/features/pot/lib/pot-read";
import { targetOf } from "@/features/pot/lib/target-of";
import { PotGate, type PotReady } from "@/features/pot/ui/PotGate";
import { useMyTeamLaunches } from "@/features/social/use-launch-updates";
import { Button } from "@/shared/ui/button";

import { SALE_COPY } from "../lib/sale-copy";
import { salePriceReasonId, saleReasonId } from "../lib/sale-reasons";
import { planKeyOf, saleRoleProblem, saleTermsOf } from "../lib/sale-terms";
import type { SaleSetup } from "../lib/sale-wire";
import type { VideoDraftControls } from "../use-video-draft";

/**
 * Enter in one of these fields must not send the post: the fields sit inside the composer's form, and Enter would send the words
 * as an ordinary post before any video is chosen. Not while an input method is turning keys into a character.
 */
function keepEnterFromPosting(event: KeyboardEvent): void {
  if (event.key === "Enter" && !event.nativeEvent.isComposing)
    event.preventDefault();
}

/** What the sale fields read and set: the composer's draft gives all of it, and so does the sheet that sells an older post. */
export type SaleFieldsControls = Pick<
  VideoDraftControls,
  "choice" | "setPrice" | "setBackersFree" | "setSale"
>;

/** The price field and the switch, then (once a price is typed) the project and what its sale needs. */
export function SaleFields({
  controls,
  locked,
  testId,
}: {
  controls: SaleFieldsControls;
  /** The fields cannot be changed now (a video is being made, or the sale is being put up). */
  locked: boolean;
  testId: string;
}) {
  const { choice } = controls;
  const launches = useMyTeamLaunches();
  const [picked, setPicked] = useState("");
  const record =
    launches.find((l) => `${l.author}:${l.id}` === picked) ??
    launches[0] ??
    null;
  const priced = choice.price.trim() !== "";
  const typed = priced ? typedPrice(choice.price, false) : null;
  const projectId = useId();
  const backersHelpId = useId();
  return (
    <div
      className="flex basis-full flex-col gap-2"
      data-testid={`${testId}-sale`}
    >
      <MoneyField
        disabled={locked}
        error={typed && !typed.ok ? typed.problem : null}
        errorId={salePriceReasonId(testId)}
        help={SALE_COPY.priceHint}
        label={`${SALE_COPY.priceLabel} (${SALE_COPY.priceUnit})`}
        onChange={controls.setPrice}
        onKeyDown={keepEnterFromPosting}
        testId={`${testId}-sale-price`}
        value={choice.price}
      />
      {priced ? (
        <div className="flex flex-col gap-0.5">
          <label className="flex items-center gap-2 text-sm font-medium max-sm:min-h-11">
            <input
              aria-checked={choice.backersFree}
              aria-describedby={backersHelpId}
              checked={choice.backersFree}
              className="size-4 max-sm:size-5"
              data-testid={`${testId}-sale-backers`}
              disabled={locked}
              onChange={(e) => controls.setBackersFree(e.target.checked)}
              onKeyDown={keepEnterFromPosting}
              role="switch"
              type="checkbox"
            />
            {SALE_COPY.backersFree}
          </label>
          <p className="text-xs text-muted-foreground" id={backersHelpId}>
            {SALE_COPY.backersFreeHelp}
          </p>
        </div>
      ) : null}
      {priced && launches.length > 1 ? (
        <label
          className="flex items-center gap-2 text-sm font-medium max-sm:min-h-11"
          htmlFor={projectId}
        >
          {SALE_COPY.projectLabel}
          <select
            className="rounded-md border border-border bg-transparent px-1.5 py-0.5 text-sm disabled:opacity-50 max-sm:min-h-11"
            data-testid={`${testId}-sale-project`}
            disabled={locked}
            id={projectId}
            onChange={(e) => setPicked(e.target.value)}
            onKeyDown={keepEnterFromPosting}
            value={record ? `${record.author}:${record.id}` : ""}
          >
            {launches.map((l) => (
              <option key={`${l.author}:${l.id}`} value={`${l.author}:${l.id}`}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {priced && record === null ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid={`${testId}-sale-note`}
          id={saleReasonId(testId)}
        >
          {SALE_COPY.noProject}
        </p>
      ) : null}
      {priced && record ? (
        <SaleProject
          controls={controls}
          key={`${record.author}:${record.id}`}
          record={record}
          testId={testId}
        />
      ) : null}
    </div>
  );
}

/** Reads the chosen project's money, then asks the wallet gate to say what is missing. */
function SaleProject({
  record,
  controls,
  testId,
}: {
  record: LaunchRecord;
  controls: SaleFieldsControls;
  testId: string;
}) {
  const pot = useProjectPot(record);
  // The build's settings do not change while the page is open: read once, so what is built from them keeps its identity.
  const sold = useMemo(() => soldNetwork(), []);
  const network = potNetwork();
  const live =
    pot.numbers && pot.numbers.removed === false ? pot.numbers : null;
  const target =
    live && recordFitsBuild(network, live) ? targetOf(live, network) : null;
  const note = (text: string) => (
    <p
      className="text-sm text-muted-foreground"
      data-testid={`${testId}-sale-note`}
      id={saleReasonId(testId)}
      role="status"
    >
      {text}
    </p>
  );
  if (pot.failed) return note(SALE_COPY.unread);
  if (pot.numbers === undefined) return note(SALE_COPY.reading);
  if (!live || !target || !sold) return note(SALE_COPY.unread);
  return (
    <PotGate chainId={live.chainId} what="put this video up for sale">
      {(ready) => (
        <SaleReady
          controls={controls}
          numbers={live}
          ready={ready}
          sold={sold}
          target={target}
          testId={testId}
        />
      )}
    </PotGate>
  );
}

/** The project can sell for this account: reads the shop's shares, shows where the money goes, and hands the draft its sale. */
function SaleReady({
  controls,
  numbers,
  ready,
  sold,
  target,
  testId,
}: {
  controls: SaleFieldsControls;
  numbers: ProjectNumbers;
  ready: PotReady;
  sold: SoldNetwork;
  target: { key: string };
  testId: string;
}) {
  const { choice, setSale } = controls;
  const role = runnerRole(numbers, ready.address);
  const roleProblem = saleRoleProblem(role.kind, ready.address);
  const plan = planKeyOf(target.key);
  const read = useMemo(() => potRead(), []);
  const shares = useQuery({
    queryKey: ["pot", "sale-shares", sold.sales, plan],
    enabled: roleProblem === null && plan !== null,
    staleTime: 10_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (plan === null) throw new Error("no plan");
      const [split, earnings] = await Promise.all([
        readSplit(read, { access: sold.sales }),
        readEarnings(read, { access: sold.sales, plan }),
      ]);
      return { split, route: routeOf(earnings).route };
    },
  });
  const setup = useMemo<SaleSetup | null>(
    () =>
      roleProblem === null && plan !== null && shares.data
        ? {
            plan,
            chainId: sold.chainId,
            sales: sold.sales,
            servers: sold.servers,
            account: ready.address,
            wallet: ready.wallet,
            read,
          }
        : null,
    [
      plan,
      read,
      ready.address,
      ready.wallet,
      roleProblem,
      shares.data,
      sold.chainId,
      sold.sales,
      sold.servers,
    ],
  );
  useEffect(() => {
    setSale(setup);
    return () => setSale(null);
  }, [setSale, setup]);

  if (roleProblem)
    return (
      <p
        className="text-sm text-destructive"
        data-testid={`${testId}-sale-role`}
        id={saleReasonId(testId)}
        role="alert"
      >
        {roleProblem}
      </p>
    );
  if (shares.isError)
    return (
      <p
        className="text-sm"
        data-testid={`${testId}-sale-unread`}
        id={saleReasonId(testId)}
        role="alert"
      >
        {SALE_COPY.unread}{" "}
        <Button
          onClick={() => void shares.refetch()}
          size="sm"
          type="button"
          variant="outline"
        >
          {SALE_COPY.tryAgain}
        </Button>
      </p>
    );
  const terms = plan ? saleTermsOf(choice, plan) : null;
  const table =
    terms?.ok && shares.data
      ? feeTable({
          what: "this video",
          rows: [{ label: SALE_COPY.feeRow, price: terms.terms.price }],
          split: shares.data.split.current,
          route: shares.data.route,
        })
      : null;
  // The table is the split in force: a change that waits for its day is said under it, with what this price would then pay.
  const changing =
    terms?.ok && shares.data
      ? splitChangeNote(shares.data.split, terms.terms.price)
      : null;
  return (
    <>
      {shares.data ? null : (
        // The add-a-video button stays off until the shop's shares are read: say so, where the button points.
        <p
          className="text-sm text-muted-foreground"
          data-testid={`${testId}-sale-note`}
          id={saleReasonId(testId)}
          role="status"
        >
          {plan === null ? SALE_COPY.unread : SALE_COPY.reading}
        </p>
      )}
      <FeeTableView table={table} testId={`${testId}-sale-split`} />
      {changing ? (
        <p
          className="text-sm"
          data-testid={`${testId}-sale-split-changes`}
          role="status"
        >
          {changing}
        </p>
      ) : null}
      {table ? (
        <p className="text-sm text-muted-foreground">{POSTS_PRICE_NOTE}</p>
      ) : null}
    </>
  );
}
