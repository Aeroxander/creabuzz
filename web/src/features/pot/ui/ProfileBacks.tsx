/**
 * "Backs" on a profile: the projects the person's linked wallet backs now, by the server's newest signed records, each
 * with its money line and its Back button where the project takes backing. A person whose backs are hidden, or who never
 * linked the account they back with, lists nothing to others; on their own profile the switch says where they stand and
 * changes it (`ShowBacksSwitch`). What is listed is decided by `lib/show-backs.ts`.
 */

import { Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef } from "react";

import { Button } from "@/shared/ui/button";

import { listedProject } from "@/features/launchpad/lib/listing";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { effectiveStage, launchCoordinate } from "@/features/launchpad/models";
import { useLaunches } from "@/features/launchpad/use-launches";

import { listMoney } from "../lib/money-facts-view";
import { focusLost } from "../lib/read-failure";
import { backsSaid, profileBacks } from "../lib/show-backs";
import { useMoneyFacts } from "../use-money-facts";
import { usePersonLinks } from "../use-show-backs";
import { BackButton } from "./BackButton";
import { ListMoneyNote, MoneyFactsLine } from "./MoneyFactsLine";
import { ShowBacksSwitch } from "./ShowBacks";

export function ProfileBacks({
  pubkey,
  isSelf,
}: {
  pubkey: string;
  isSelf: boolean;
}) {
  const launches = useLaunches();
  const listed = useMemo(() => {
    const raises = raisesOffered();
    return (launches.data ?? []).filter((l) =>
      listedProject(l.record, effectiveStage(l), raises),
    );
  }, [launches.data]);
  const money = useMoneyFacts(listed);
  const { showing } = usePersonLinks(pubkey);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const byCoordinate = useMemo(
    () =>
      new Map(
        listed.map((l) => [
          launchCoordinate(l.record.author, l.record.id),
          l.record,
        ]),
      ),
    [listed],
  );
  const now = Math.floor(Date.now() / 1000);
  const found =
    money.records && showing?.kind === "shown"
      ? profileBacks(money.records, pubkey, showing.wallet, now)
      : null;
  const rows = (found?.backs ?? []).filter((b) =>
    byCoordinate.has(b.coordinate),
  );
  const lines = money.records
    ? listMoney(
        money.records,
        rows.map((b) => b.coordinate),
        now,
      )
    : null;
  // Only once the person's backs could be looked for: never "none" for a list not read yet.
  const said =
    found === null
      ? null
      : backsSaid({
          listed: rows.length,
          failed: (money.read?.failed.length ?? 0) > 0,
          partial:
            found.unsure ||
            money.cut ||
            // Only the first page of projects is read: a project past it is not looked at.
            launches.hasMore ||
            launches.cut ||
            (money.read?.unsure.length ?? 0) > 0,
          isSelf,
        });
  // Try again found every record: its button is gone, so focus goes to the section's title, not to the page.
  const retried = useRef(false);
  const failed = said?.kind === "failed";
  useEffect(() => {
    if (failed || !retried.current) return;
    retried.current = false;
    if (focusLost(document.activeElement, document.body))
      title.current?.focus();
  }, [failed]);
  if (!money.shown) return null;
  // Others see the list only when there is one.
  if (!isSelf && rows.length === 0) return null;
  return (
    <section
      aria-labelledby={titleId}
      className="mt-3 flex flex-col gap-2"
      data-testid="profile-backs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3
          className="text-sm font-bold"
          id={titleId}
          ref={title}
          tabIndex={-1}
        >
          Backs
        </h3>
        <ListMoneyNote money={lines} />
      </div>
      {rows.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {rows.map(({ coordinate }) => {
            const record = byCoordinate.get(coordinate);
            const numbers = money.records?.get(coordinate);
            if (!record) return null;
            return (
              <li
                className="flex flex-wrap items-start justify-between gap-3"
                data-testid="profile-back"
                key={coordinate}
              >
                <div className="min-w-0 flex-1">
                  <Link
                    className="text-sm font-semibold hover:underline"
                    params={{ launchId: record.id }}
                    search={{ author: record.author }}
                    to="/launchpad/$launchId"
                  >
                    {record.name}
                  </Link>
                  <MoneyFactsLine line={lines?.lines.get(coordinate)} />
                </div>
                {/* No box of its own: the offer after a Back wraps under the row. */}
                {numbers ? (
                  <BackButton name={record.name} numbers={numbers} />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {said?.kind === "none" ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="profile-backs-none"
        >
          {said.say}
        </p>
      ) : said?.kind === "failed" ? (
        <p className="text-sm" data-testid="profile-backs-failed" role="alert">
          {said.say}{" "}
          <Button
            onClick={() => {
              retried.current = true;
              money.retry();
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </p>
      ) : said ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="profile-backs-note"
        >
          {said.say}
        </p>
      ) : null}
      {isSelf ? <ShowBacksSwitch /> : null}
    </section>
  );
}
