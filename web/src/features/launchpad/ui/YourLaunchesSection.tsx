/**
 * What happened on your launches while you were away: new supporters, and
 * backers waiting to be let into the backers room. Shown at the top of
 * notifications, and only when there is something to act on, or when it could
 * not be checked (then it says so and offers a retry, rather than looking empty).
 */

import { Link } from "@tanstack/react-router";
import { Rocket } from "lucide-react";

import { useUserNames } from "@/features/profiles/use-profiles";

import { newFollowersLead } from "../lib/supporters";
import { useFounderActivity } from "../use-founder-activity";
import { useAdmitBackers } from "../use-launch-chat";
import type { Launch } from "../models";

function LaunchLink({
  id,
  author,
  children,
}: {
  id: string;
  author: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      className="font-semibold underline"
      params={{ launchId: id }}
      search={{ action: undefined, author }}
      to="/launchpad/$launchId"
    >
      {children}
    </Link>
  );
}

function WaitingBackers({ launch }: { launch: Launch }) {
  const { waiting } = useAdmitBackers(launch);
  const nameOf = useUserNames(waiting);
  if (!launch.record.chat.backers || waiting.length === 0) return null;
  return (
    <li data-testid="your-launches-waiting">
      {waiting.length === 1
        ? `${nameOf(waiting[0])} is waiting to join the backers room of `
        : `${waiting.length} backers are waiting to join the backers room of `}
      <LaunchLink author={launch.record.author} id={launch.record.id}>
        {launch.record.name}
      </LaunchLink>
    </li>
  );
}

export function YourLaunchesSection() {
  const { rows, mine, failed, retry } = useFounderActivity();
  const withBackers = mine.filter((launch) => launch.record.chat.backers);
  if (rows.length === 0 && withBackers.length === 0 && !failed) return null;
  return (
    <section
      aria-label="Your launches"
      className="border-b border-primary/30 bg-primary/[0.04] px-4 py-3"
      data-testid="your-launches"
    >
      <h2 className="flex items-center gap-2 text-sm font-bold text-primary-ink">
        <Rocket aria-hidden className="h-4 w-4" /> Your launches
      </h2>
      {failed ? (
        <p className="mt-1.5 text-sm" data-testid="your-launches-failed">
          Couldn't check your projects for new followers.{" "}
          <button
            className="font-semibold underline"
            data-testid="your-launches-retry"
            onClick={retry}
            type="button"
          >
            Try again
          </button>
        </p>
      ) : null}
      <ul className="mt-1.5 space-y-1 text-sm">
        {rows.map((row) => (
          <li data-testid="your-launches-supporters" key={row.coord}>
            {newFollowersLead(row.fresh)}
            <LaunchLink author={row.author} id={row.id}>
              {row.name}
            </LaunchLink>
          </li>
        ))}
        {withBackers.map((launch) => (
          <WaitingBackers
            key={`${launch.record.author}:${launch.record.id}`}
            launch={launch}
          />
        ))}
      </ul>
    </section>
  );
}
