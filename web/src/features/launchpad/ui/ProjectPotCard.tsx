/**
 * The project's money on its page: what the project holds, what one Share gives if taken out now, where the project
 * stands and what the team may take a day. Shown only for a project whose record names a pot. The figures are the
 * server's record, said with its age; a record older than a day shows no figures. After a step of the person's own the
 * figures move once the server's record counts it; when it has not after a few minutes, that is said, with Check again.
 * The account that runs the project also checks in and draws the daily allowance here ("Run the money").
 */

import { recordFitsBuild } from "@creaton/core/pot/build-fit.ts";
import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
import { useEffect, useMemo, useRef } from "react";

import {
  backingOpen,
  backOffered,
  holderActionsOffered,
  potSwitches,
} from "@/features/pot/lib/pot-offered";
import { potNetwork } from "@/features/pot/lib/pot-network";
import { focusLost } from "@/features/pot/lib/read-failure";
import { staleWords } from "@/features/pot/lib/take-out-view";
import { targetOf } from "@/features/pot/lib/target-of";
import { BackBox } from "@/features/pot/ui/BackBox";
import { KeepAccess } from "@/features/pot/ui/KeepAccess";
import { BackedByLine } from "@/features/pot/ui/FollowedBacks";
import { ClaimsList } from "@/features/pot/ui/ClaimsList";
import { OtherOpening } from "@/features/pot/ui/OtherOpening";
import { RunnerBlock } from "@/features/pot/ui/RunnerBlock";
import { YourShares } from "@/features/pot/ui/YourShares";
import { AgentWalletMount } from "@/features/pq/ui/AgentWalletMount";
import { useFollowedBacks } from "@/features/pot/use-followed-backs";
import {
  SellingMount,
  sellingOffered,
} from "@/features/access/ui/SellingMount";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Chip } from "@/shared/ui/chip";

import {
  dayText,
  freshnessOf,
  type ProjectNumbers,
  quietStateAt,
  type RemovedNumbers,
  timeText,
} from "../lib/pot-record";
import {
  allowanceWords,
  doorShutWords,
  NOT_A_RETURN,
  smallDollarsText,
  stateWords,
  teamPartPercent,
} from "../lib/pot-words";
import { type LaunchRecord, launchCoordinate } from "../models";
import { useProjectPot } from "../use-project-pot";

function Row({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm font-semibold" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

/** Asks for the record again. It stays focusable while a read is out, so a keyboard does not lose its place. */
function LookAgain({
  onClick,
  reading,
  label = "Look again",
  busy = "Looking…",
  testId = "project-pot-look-again",
}: {
  onClick: () => void;
  reading: boolean;
  label?: string;
  busy?: string;
  testId?: string;
}) {
  return (
    <Button
      className="mt-2"
      data-testid={testId}
      aria-disabled={reading}
      onClick={() => {
        if (!reading) onClick();
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      {reading ? busy : label}
    </Button>
  );
}

/** The id of the card's heading: where focus goes when the card takes the place of the one that opened the pot. */
export const MONEY_HEADING_ID = "project-money-heading";

/** The record when it is a pot's numbers; null for none, or for a launch that left the network. */
function potOf(
  numbers: ProjectNumbers | RemovedNumbers | null | undefined,
): ProjectNumbers | null {
  return numbers && numbers.removed === false ? numbers : null;
}

export function ProjectPotCard({
  record,
  isFounder = false,
}: {
  record: LaunchRecord;
  /**
   * The founder (a person) is looking: told of another opening this browser remembers that the page is not tied to, and
   * which account runs the money when the wallet shows another.
   */
  isFounder?: boolean;
}) {
  const pot = useProjectPot(record);
  const heading = useRef<HTMLHeadingElement>(null);
  // Check again found a record that counts the step: its button is gone, so focus goes to the card's heading.
  const unread = pot.stepUnread;
  const wasUnread = useRef(unread);
  useEffect(() => {
    const was = wasUnread.current;
    wasUnread.current = unread;
    if (was && !unread && focusLost(document.activeElement, document.body))
      heading.current?.focus();
  }, [unread]);
  // "Backed by Jo, who you follow", from this project's own record.
  const coordinate = launchCoordinate(record.author, record.id);
  const ownRecord = potOf(pot.numbers);
  const ownRecords = useMemo(
    () => (ownRecord ? new Map([[coordinate, ownRecord]]) : null),
    [ownRecord, coordinate],
  );
  const followed = useFollowedBacks(ownRecords);
  if (!pot.offered) return null;
  const { numbers } = pot;
  const now = Math.floor(Date.now() / 1000);
  const live = potOf(numbers);
  const stale = live ? freshnessOf(live, now).level === "stale" : false;
  const state = live && !stale ? stateWords(live, now) : null;
  const team = live && !stale ? teamPartPercent(live) : null;
  // Said only while the project is open: a quiet or wound-down project's own sentence already says backing stopped.
  const door =
    live && !stale && quietStateAt(live, now) === "active"
      ? doorShutWords(live, now)
      : null;
  // Backing is offered on an open project whose door the record says is open (the door's own sentence is said above
  // otherwise), on a build that names a pot network and a server that has not said no. The box says the rest.
  // The same rule a row's Back button follows (`backingOpen`), so the page and a row never disagree.
  const backing = live && backingOpen(live, now) && backOffered(potSwitches());
  // A holder sees what they hold and takes it out whatever the door, the investing switch or the record's age: only a
  // build with a pot network and a record that names its contracts are needed.
  const target =
    live && holderActionsOffered(potSwitches())
      ? targetOf(live, potNetwork())
      : null;
  const queue =
    live && typeof live.tasks === "object" && live.tasks ? live.tasks : null;
  const dueSecs = queue ? queue.limits.dueSecs : null;
  // Money a person who took out is owed from a task, with a look back for it: wherever Your Shares is, on a record that
  // lists the project's tasks (where the look back starts and stops).
  const claims =
    live && target && queue ? (
      <ClaimsList
        asOf={live.asOf.time}
        queue={queue}
        target={target}
        windDownAt={live.windDown?.at ?? null}
      />
    ) : null;
  // Where the Back box's own gate is drawn it is the one that says what is missing; Your Shares waits quietly behind it.
  const backGate = Boolean(backing && recordFitsBuild(potNetwork(), live));
  const yours = target ? (
    <YourShares
      claimsHere={claims !== null}
      dueSecs={dueSecs}
      quiet={backGate}
      target={target}
    />
  ) : null;
  // A backer of a project with private-post settings keeps their access for this period: one line, shown only to them.
  const keepAccess = target ? <KeepAccess target={target} /> : null;
  // The account that runs the project checks in and draws here, whatever the record's age; a record whose contracts this
  // build does not know offers nothing to send.
  const runner =
    live && target && recordFitsBuild(potNetwork(), live) ? (
      <RunnerBlock
        heading={() => heading.current}
        isFounder={isFounder}
        numbers={live}
      />
    ) : null;
  // The agent wallet sits under "Run the money": its own mount decides who is offered what, and loads its code only for the
  // account that runs the project alone, on a build that names an agent wallet network.
  const agentWallet =
    live && target && recordFitsBuild(potNetwork(), live) ? (
      <AgentWalletMount numbers={live} />
    ) : null;
  // The creator's Selling card sits beside the Money card (its own chunk, loaded only when offered).
  const selling =
    live && target && sellingOffered(isFounder, live, target) ? (
      <SellingMount numbers={live} target={target} />
    ) : null;
  return (
    <>
      <Card className="p-4" data-testid="project-pot">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            className="text-base font-semibold outline-none"
            id={MONEY_HEADING_ID}
            ref={heading}
            tabIndex={-1}
          >
            Money
          </h2>
          {live && mustSayPlayMoney(live.playMoney) ? (
            <Chip data-testid="project-pot-play" tone="neutral">
              Play money
            </Chip>
          ) : null}
        </div>
        {isFounder ? (
          <OtherOpening heading={() => heading.current} record={record} />
        ) : null}
        {pot.failed ? (
          <p
            className="mt-2 text-sm"
            data-testid="project-pot-failed"
            role="alert"
          >
            Couldn't read the project's money.{" "}
            <Button
              onClick={pot.retry}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </p>
        ) : numbers === undefined ? (
          <p className="mt-2 text-sm text-muted-foreground" role="status">
            Reading the project's money…
          </p>
        ) : numbers === null ? (
          <div data-testid="project-pot-none">
            <p className="mt-2 text-sm text-muted-foreground">
              The server has not read this project's money yet. No figures are
              shown until it has.
            </p>
            <LookAgain onClick={pot.retry} reading={pot.reading} />
          </div>
        ) : !live ? (
          <p
            className="mt-2 text-sm text-muted-foreground"
            data-testid="project-pot-removed"
          >
            This project's launch left the network, so it has no money to show.
          </p>
        ) : stale || !state ? (
          <div data-testid="project-pot-stale">
            <p className="mt-2 text-sm">
              {staleWords(dayText(live.builtAt), target !== null)}
            </p>
            <LookAgain onClick={pot.retry} reading={pot.reading} />
            {yours}
            {claims}
            {runner}
            {agentWallet}
          </div>
        ) : (
          <>
            <dl className="mt-2 divide-y divide-border">
              <Row
                label="The project's money"
                testId="project-pot-money"
                value={`${smallDollarsText(live.money.pot)} dollars`}
              />
              <Row
                label="What one Share gives if taken out now"
                testId="project-pot-share"
                value={`${smallDollarsText(live.value.leaveValue)} dollars`}
              />
              <Row
                label="Where it stands"
                testId="project-pot-state"
                value={state.label}
              />
            </dl>
            {pot.stepUnread ? (
              <div data-testid="project-pot-step-unread">
                <p className="mt-2 text-sm" role="status">
                  The server has not read your last step yet, so these figures
                  are from before it.
                </p>
                <LookAgain
                  busy="Checking…"
                  label="Check again"
                  onClick={pot.retry}
                  reading={pot.reading}
                  testId="project-pot-check-again"
                />
              </div>
            ) : null}
            <BackedByLine
              className="mt-2 block text-sm"
              line={followed.lines.get(coordinate)?.backedBy}
            />
            {freshnessOf(live, now).level === "as-of" ? (
              <p
                className="mt-2 text-sm text-muted-foreground"
                data-testid="project-pot-as-of"
              >
                Numbers as of {timeText(live.asOf.time)}
              </p>
            ) : null}
            <p className="mt-2 text-sm" data-testid="project-pot-meaning">
              {state.meaning}
            </p>
            {door !== null ? (
              <p className="mt-2 text-sm" data-testid="project-pot-door">
                {door}
              </p>
            ) : null}
            <p
              className="mt-2 text-sm text-muted-foreground"
              data-testid="project-pot-allowance"
            >
              {allowanceWords(live)}
            </p>
            {team !== null ? (
              <p
                className="mt-2 text-sm text-muted-foreground"
                data-testid="project-pot-team"
              >
                The team's side gets {team}% of anything above what backers put
                in. Backers are paid back what they put in first.
              </p>
            ) : null}
            <p className="mt-2 text-sm text-muted-foreground">{NOT_A_RETURN}</p>
            {backing ? <BackBox numbers={live} /> : null}
            {yours}
            {keepAccess}
            {claims}
            {runner}
            {agentWallet}
          </>
        )}
      </Card>
      {selling}
    </>
  );
}
