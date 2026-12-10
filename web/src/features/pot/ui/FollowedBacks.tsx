/**
 * Home's "Backed by people you follow": "Jo backs Tide Maps", one line per project, most people you follow first, each
 * with its Back button where the project takes backing now (`BackButton`). From the people you follow, the wallet each
 * links now and the server's newest signed records (`use-followed-backs.ts`). Shows nothing for someone signed out, or
 * when none of the people you follow back a listed project. When a line may be missing, that is said once under them.
 */

import { Link } from "@tanstack/react-router";
import { useId, useMemo } from "react";

import { listedProject } from "@/features/launchpad/lib/listing";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { effectiveStage, launchCoordinate } from "@/features/launchpad/models";
import { useLaunches } from "@/features/launchpad/use-launches";

import type { ProjectNumbers } from "@creaton/core/pot/record/numbers.ts";

import { type FollowedLine, useFollowedBacks } from "../use-followed-backs";
import { useMoneyFacts } from "../use-money-facts";
import { BackButton } from "./BackButton";

/** The most projects the group lists. */
const HOME_ROWS = 5;

export function FollowedBacks() {
  const launches = useLaunches();
  const listed = useMemo(() => {
    const raises = raisesOffered();
    return (launches.data ?? []).filter((l) =>
      listedProject(l.record, effectiveStage(l), raises),
    );
  }, [launches.data]);
  const money = useMoneyFacts(listed);
  const followed = useFollowedBacks(money.records, {
    read: money.read,
    cut: money.cut,
  });
  const titleId = useId();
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
  const rows = [...followed.lines.values()]
    .filter((line) => byCoordinate.has(line.coordinate))
    .slice(0, HOME_ROWS);
  if (rows.length === 0) return null;
  return (
    <section
      aria-labelledby={titleId}
      className="glass rounded-2xl border p-4"
      data-testid="followed-backs"
    >
      <h2 className="text-sm font-bold" id={titleId}>
        Backed by people you follow
      </h2>
      <ul className="mt-2 flex flex-col gap-2">
        {rows.map((line) => {
          const record = byCoordinate.get(line.coordinate);
          const numbers = money.records?.get(line.coordinate);
          if (!record) return null;
          return (
            <li
              className="flex flex-wrap items-center justify-between gap-3"
              data-testid="followed-back"
              key={line.coordinate}
            >
              <p
                className="min-w-0 flex-1 text-sm"
                data-testid="followed-back-line"
              >
                {line.lead}{" "}
                <Link
                  className="font-semibold hover:underline"
                  params={{ launchId: record.id }}
                  search={{ author: record.author }}
                  to="/launchpad/$launchId"
                >
                  {record.name}
                </Link>
              </p>
              {/* No box of its own: the Back button sits at the row's end, and the offer after a Back wraps under the row. */}
              {numbers ? (
                <BackButton name={record.name} numbers={numbers} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {followed.note ? (
        <p
          className="mt-2 text-xs text-muted-foreground"
          data-testid="followed-backs-note"
          role="status"
        >
          {followed.note}
        </p>
      ) : null}
    </section>
  );
}

/** "Backed by Jo and 2 others you follow" on a project's row or page; nothing when no line is known. */
export function BackedByLine({
  line,
  className = "mt-0.5 block text-xs text-muted-foreground",
}: {
  line: string | undefined;
  className?: string;
}) {
  if (!line) return null;
  return (
    <span className={className} data-testid="followed-backed-by">
      {line}
    </span>
  );
}

/**
 * A project card's backing: "Backed by Jo, who you follow" and its Back button, each only where known and offered.
 * Nothing at all when neither is.
 */
export function RowBacking({
  coordinate,
  name,
  followed,
  records,
}: {
  coordinate: string;
  name: string;
  followed: ReadonlyMap<string, FollowedLine>;
  records: ReadonlyMap<string, ProjectNumbers> | null;
}) {
  const line = followed.get(coordinate)?.backedBy;
  const numbers = records?.get(coordinate);
  if (!line && !numbers) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
      <BackedByLine className="text-xs text-muted-foreground" line={line} />
      {numbers ? <BackButton name={name} numbers={numbers} /> : null}
    </div>
  );
}
