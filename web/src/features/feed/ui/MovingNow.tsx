/**
 * "Moving now": a strip of the projects with the most real activity this week, at the top of Home. One tap opens a
 * project. The order is days the team posted on (`lib/moving.ts`), never when a record was saved, and never a price.
 *
 * Each card is name, one line and a reason to look. Where the project has a pot, its money line sits under the reason:
 * the money in it, its backers and what one Share gives, from the record the server signed
 * (`features/pot/lib/money-facts-view.ts`), with "Play money" said once for the strip.
 */

import { Link } from "@tanstack/react-router";
import { useMemo } from "react";

import { listedProject } from "@/features/launchpad/lib/listing";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { effectiveStage, launchCoordinate } from "@/features/launchpad/models";
import { useLaunches } from "@/features/launchpad/use-launches";
import { listMoney } from "@/features/pot/lib/money-facts-view";
import {
  MoneyFactsLine,
  ListMoneyNote,
} from "@/features/pot/ui/MoneyFactsLine";
import { useMoneyFacts } from "@/features/pot/use-money-facts";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";

import { movingLine, movingNow } from "../lib/moving";

/** A project's mark until it has a picture: its first letter, on a colour of its own. */
export function ProjectMark({
  name,
  image,
  className = "h-9 w-9 text-sm",
}: {
  name: string;
  image?: string | null;
  className?: string;
}) {
  return image ? (
    <img
      alt=""
      className={`shrink-0 rounded-xl object-cover ${className}`}
      src={image}
    />
  ) : (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-xl bg-primary/15 font-black text-primary-ink ${className}`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function MovingNow() {
  const launches = useLaunches();
  const moving = useMemo(() => {
    const raises = raisesOffered();
    return movingNow(
      (launches.data ?? []).filter((l) =>
        listedProject(l.record, effectiveStage(l), raises),
      ),
      Math.floor(Date.now() / 1000),
    );
  }, [launches.data]);
  const movingLaunches = useMemo(() => moving.map((m) => m.launch), [moving]);
  const money = useMoneyFacts(movingLaunches);
  if (launches.isError && !launches.data)
    return (
      <p className="text-sm" data-testid="moving-now-failed" role="alert">
        Couldn't load which projects are moving.{" "}
        <Button
          onClick={() => void launches.refetch()}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </p>
    );
  if (moving.length === 0) return null;
  const now = Math.floor(Date.now() / 1000);
  const coordinateOf = (l: (typeof movingLaunches)[number]) =>
    launchCoordinate(l.record.author, l.record.id);
  const cardMoney = money.records
    ? listMoney(money.records, movingLaunches.map(coordinateOf), now)
    : null;
  return (
    <section aria-labelledby="moving-now-title" data-testid="moving-now">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold" id="moving-now-title">
          Moving now
        </h2>
        <ListMoneyNote money={cardMoney} />
      </div>
      <ul className="-mx-1 mt-2 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
        {moving.map(({ launch, days, lastAt }) => (
          <li
            className="w-72 shrink-0 snap-start"
            data-testid="moving-now-item"
            key={`${launch.record.author}:${launch.record.id}`}
          >
            <Link
              className="glass flex h-full items-center gap-3 rounded-2xl border p-3 transition-colors hover:border-primary/60"
              params={{ launchId: launch.record.id }}
              search={{ author: launch.record.author }}
              to="/launchpad/$launchId"
            >
              <ProjectMark
                image={launch.record.image}
                name={launch.record.name}
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold">
                  {launch.record.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {movingLine({ days, lastAt }, now)}
                </span>
                <MoneyFactsLine
                  line={cardMoney?.lines.get(coordinateOf(launch))}
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {launches.newsCut || launches.hasMore ? (
        <div className="px-1" role="status">
          <div className="flex items-center gap-3">
            <Chip tone="neutral">Newest only</Chip>
            <MoreInfo label="Which projects?">
              From the newest projects and their newest news.
            </MoreInfo>
          </div>
        </div>
      ) : null}
    </section>
  );
}
