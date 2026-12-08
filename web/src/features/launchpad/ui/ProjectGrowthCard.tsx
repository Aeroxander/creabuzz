/**
 * A live project's growth numbers on its page, and the founder's way to say a project being built is now live.
 *
 * Live: two tiles, users and revenue last month, each with its newest number, how it compares with the first one
 * ("Up from 240 on 3 Nov") and a small line of every number so far. Every number says where it came from ("Reported by
 * the team"), and "Every number" lists them all as text, so nothing is read from the line alone. With no numbers yet,
 * a visitor is told so and the team is pointed at the weekly update, where numbers are added.
 *
 * Being built: nothing for a visitor. The founder gets "Is it live?" and a "We're live" button, which saves the project
 * record again with only that changed (`recordToInput`), so nothing else on it is lost.
 */

import { toast } from "sonner";

import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Chip } from "@/shared/ui/chip";

import {
  formatRevenue,
  formatUsers,
  GROWTH_LABEL,
  GROWTH_SOURCE_LABEL,
  growthChangeLine,
  growthRateLine,
  type GrowthPoint,
  type GrowthSeries,
  weeklyGrowth,
} from "../lib/growth";
import { recordToInput } from "../lib/record-input";
import type { Launch } from "../models";
import { useCreateLaunch } from "../use-launches";
import { useGrowth } from "../use-growth";

function day(at: number): string {
  return new Date(at * 1000).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** The line of every number, oldest on the left. Drawn only; the tile's words and "Every number" say the same. */
function Sparkline({ points }: { points: readonly GrowthPoint[] }) {
  if (points.length < 2) return null;
  const width = 160;
  const height = 36;
  const pad = 4;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const xy = points.map((p, i) => ({
    x: pad + (i * (width - 2 * pad)) / (points.length - 1),
    y: height - pad - ((p.value - min) * (height - 2 * pad)) / span,
  }));
  const last = xy[xy.length - 1];
  return (
    <svg
      aria-hidden="true"
      className="mt-2 h-9 w-full max-w-40 text-muted-foreground"
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
    >
      <polyline
        fill="none"
        points={xy.map((p) => `${p.x},${p.y}`).join(" ")}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
      <circle
        className="fill-primary stroke-background"
        cx={last.x}
        cy={last.y}
        r={4}
        strokeWidth={2}
      />
    </svg>
  );
}

function Tile({
  label,
  points,
  format,
  testId,
  weekly = false,
}: {
  label: string;
  points: readonly GrowthPoint[];
  format: (value: number) => string;
  testId: string;
  /** Also say how fast the number has been changing per week, when there are numbers enough to say it fairly. */
  weekly?: boolean;
}) {
  const newest = points[points.length - 1];
  const change = growthChangeLine(points, format);
  const rate = weekly
    ? weeklyGrowth(points, Math.floor(Date.now() / 1000))
    : null;
  return (
    <div
      className="rounded-xl border border-border bg-background/60 p-3"
      data-testid={testId}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      {newest ? (
        <>
          <p
            className="text-2xl font-semibold tabular-nums"
            data-testid={`${testId}-value`}
          >
            {format(newest.value)}
          </p>
          <p className="text-xs text-muted-foreground">
            {change ?? `On ${day(newest.at)}`}
          </p>
          {rate ? (
            <p className="text-xs font-medium" data-testid={`${testId}-rate`}>
              {growthRateLine(rate.rate)}
            </p>
          ) : null}
          <Sparkline points={points} />
        </>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Not given yet</p>
      )}
    </div>
  );
}

function EveryNumber({ series }: { series: GrowthSeries }) {
  const currency = series.currency;
  const rows = [
    ...series.users.map((p) => ({
      at: p.at,
      what: `${GROWTH_LABEL.users}: ${formatUsers(p.value)}`,
    })),
    ...(currency
      ? series.revenue.map((p) => ({
          at: p.at,
          what: `${GROWTH_LABEL.revenue}: ${formatRevenue(p.value, currency)}`,
        }))
      : []),
  ].sort((a, b) => b.at - a.at);
  return (
    <details className="mt-3" data-testid="growth-every-number">
      <summary className="cursor-pointer text-sm font-medium max-sm:min-h-11">
        Every number
      </summary>
      <ul className="mt-2 flex flex-col gap-1 text-sm">
        {rows.map((row) => (
          <li key={`${row.at}-${row.what}`}>
            <span className="text-muted-foreground">{day(row.at)}</span> ·{" "}
            {row.what}
          </li>
        ))}
      </ul>
    </details>
  );
}

function GoLive({ launch }: { launch: Launch }) {
  const save = useCreateLaunch();
  const goLive = async () => {
    try {
      await save.mutateAsync(recordToInput(launch.record, { phase: "live" }));
      toast.success("Your project is live.");
    } catch {
      toast.error("Couldn't save. Try again.");
    }
  };
  return (
    <Card className="border-dashed border-primary/60 p-4" data-testid="go-live">
      <h2 className="text-sm font-bold">Is it live?</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Once people use it or pay for it, your page shows how it grows: users
        and revenue, from your weekly updates.
      </p>
      <Button
        className="mt-3 max-sm:h-11"
        data-testid="go-live-button"
        disabled={save.isPending}
        onClick={() => void goLive()}
        type="button"
      >
        {save.isPending ? "Saving…" : "We're live"}
      </Button>
    </Card>
  );
}

export function ProjectGrowthCard({
  launch,
  isFounder,
  onTeam,
  onPost,
}: {
  launch: Launch;
  /** The founder, signing as a person: the one who may change the project record. */
  isFounder: boolean;
  onTeam: boolean;
  /** Opens the weekly update, where numbers are added. */
  onPost: () => void;
}) {
  const live = launch.record.phase === "live";
  const growth = useGrowth(launch.record);
  if (!live) return isFounder ? <GoLive launch={launch} /> : null;
  const { series } = growth;
  const empty =
    series !== null && series.users.length === 0 && series.revenue.length === 0;
  return (
    <Card className="p-4" data-testid="growth">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">Growth</h2>
        <Chip data-testid="growth-source" tone="neutral">
          {GROWTH_SOURCE_LABEL.team}
        </Chip>
      </div>
      {growth.failed ? (
        <p className="mt-2 text-sm" data-testid="growth-failed" role="alert">
          Couldn't read the numbers.{" "}
          <Button
            onClick={growth.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </p>
      ) : series === null ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          Reading the numbers…
        </p>
      ) : empty ? (
        <p className="mt-2 text-sm" data-testid="growth-empty">
          {onTeam ? (
            <>
              No numbers yet. Add users and revenue in your weekly update.{" "}
              <Button
                className="max-sm:h-11"
                data-testid="growth-add"
                onClick={onPost}
                size="sm"
                type="button"
                variant="outline"
              >
                Post an update
              </Button>
            </>
          ) : (
            "No numbers yet."
          )}
        </p>
      ) : (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Tile
              format={formatUsers}
              label={GROWTH_LABEL.users}
              points={series.users}
              testId="growth-users"
              weekly
            />
            <Tile
              format={(value) => formatRevenue(value, series.currency ?? "USD")}
              label={GROWTH_LABEL.revenue}
              points={series.revenue}
              testId="growth-revenue"
            />
          </div>
          <EveryNumber series={series} />
        </>
      )}
    </Card>
  );
}
