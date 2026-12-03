/**
 * The three card shapes of the Discover directory.
 *
 * Each card answers the Paperclip questions in order — *what is happening*
 * (the title + one line of state), *does it need me* (stage / open roles /
 * seats), *what do I do about it* (one primary CTA) — and every figure it
 * prints carries its provenance (`card.sources`, `teamSource`), so a reader
 * can tell a receipt-proven DAO from a project that has only been pitched.
 *
 * Addresses follow the fund-flow honesty convention
 * (`launchpad/lib/fund-flow.ts:375`): mono, titled in full, and linked only
 * when the chain has a known explorer — otherwise the raw address is shown
 * with the explorer gap stated instead of a dead link.
 */
import { Link } from "@tanstack/react-router";
import { ArrowRight, Users } from "lucide-react";
import type { ReactNode } from "react";

import type { DaoCard } from "@/features/discover/lib/directory";
import {
  canBackLaunch,
  deploymentRoleName,
} from "@/features/discover/lib/directory";
import { launchCoord } from "@/features/feed/ui/LaunchVoteCard";
import { useChainBlockHeight } from "@/features/feed/use-feed";
import { useLaunchFollows } from "@/features/feed/use-launch-follows";
import { LaunchCard } from "@/features/launchpad/ui/LaunchCard";
import {
  effectiveFunding,
  isContributorProject,
} from "@/features/launchpad/lib/funding";
import { useContributorProvenance } from "@/features/launchpad/use-contributor-provenance";
import { daoOfLaunch } from "@/features/launchpad/lib/dao-of-launch";
import { isIdea } from "@/features/launchpad/lib/idea";
import { openCardLabel } from "@/features/launchpad/lib/project-list-copy";
import { resolveUserName, useProfiles } from "@/features/profiles/use-profiles";
import { effectiveStage, type Launch } from "@/features/launchpad/models";
import { ProgressBar, StageBadge } from "@/features/launchpad/ui/widgets";
import { truncatePubkey } from "@/shared/lib/pubkey";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import type { ProjectSummary } from "@/features/projects/lib/state";
import {
  ProjectCardFrame,
  RoleChip,
} from "@/features/projects/ui/ProjectCardFrame";

/** One address line: full value, mono, linked when an explorer is known. */
function AddressLine({
  address,
  label,
  url,
  chainId,
}: {
  address: string;
  label: string;
  url: string | null;
  chainId: number | null;
}) {
  return (
    <div className="min-w-0">
      <span className="text-2xs font-medium tracking-wide text-black/70 uppercase dark:text-white/70">
        {label}
      </span>
      {url ? (
        <a
          className="block font-mono text-xs break-all underline"
          href={url}
          rel="noopener noreferrer"
          target="_blank"
          title={address}
        >
          {address}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <span className="block font-mono text-xs break-all" title={address}>
          {address}
        </span>
      )}
      <span className="text-2xs text-black/70 dark:text-white/70">
        {url
          ? "link opens its public page"
          : chainId === null
            ? "no public page for this network"
            : "no public page for this network"}
      </span>
    </div>
  );
}

/**
 * A contributor project's DAO, as far as it was checked: made by the contributor kit (the one way this app sets a
 * project up), or only claimed by its record.
 */
function ContributorDaoSource({
  chainId,
  dao,
}: {
  chainId: string | null;
  dao: string | null;
}) {
  const { provenance } = useContributorProvenance(chainId, dao);
  return (
    <span className="shrink-0" data-testid="discover-dao-checked">
      {provenance === "kit"
        ? "Set up the standard way"
        : provenance === "reading"
          ? "Checking how it was set up…"
          : "Not set up the standard way"}
    </span>
  );
}

/**
 * A contributor project's DAO card: its page is the project's own, with nothing to join from here. It shows names
 * only, never the DAO's address: the project page carries that (with copy and explorer link), and this card is on the
 * hosted pilot's main directory page.
 */
function ContributorDaoCard({
  card,
  launch,
  nameOf,
}: {
  card: DaoCard;
  launch: NonNullable<DaoCard["launch"]>;
  nameOf: (pubkey: string) => string;
}) {
  return (
    <li>
      <Card
        className="flex h-full flex-col gap-3 p-4"
        data-testid="discover-dao"
      >
        <div className="flex items-start justify-between gap-2">
          <Link
            className="min-w-0 flex-1 truncate text-base font-semibold hover:underline"
            data-testid="discover-dao-title"
            params={{ launchId: launch.id }}
            search={{ action: undefined, author: launch.author }}
            to="/launchpad/$launchId"
          >
            {card.name}
          </Link>
          <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-2xs font-medium text-emerald-700 dark:text-emerald-300">
            DAO
          </span>
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-2xs text-black/70 dark:text-white/70">
          <span className="truncate" title={card.founder ?? undefined}>
            {card.founder ? nameOf(card.founder) : "founder not recorded"}
          </span>
          <ContributorDaoSource chainId={launch.chainId} dao={card.dao} />
        </div>
        <div className="flex gap-2">
          <Button asChild className="max-sm:h-11" size="sm" variant="outline">
            <Link
              params={{ launchId: launch.id }}
              search={{ action: undefined, author: launch.author }}
              to="/launchpad/$launchId"
            >
              Open project
            </Link>
          </Button>
        </div>
      </Card>
    </li>
  );
}

export function DiscoverDaoCard({
  card,
  nameOf,
}: {
  card: DaoCard;
  nameOf: (pubkey: string) => string;
}) {
  if (card.launch) {
    return (
      <ContributorDaoCard card={card} launch={card.launch} nameOf={nameOf} />
    );
  }
  const address = card.dao ?? card.contract?.address ?? null;
  const addressLabel = card.dao
    ? "Network address"
    : card.contract
      ? `Contract · ${deploymentRoleName(card.contract.role)}`
      : "Address on the network";
  return (
    <li>
      <Card
        className="flex h-full flex-col gap-3 p-4"
        data-testid="discover-dao"
      >
        <div className="flex items-start justify-between gap-2">
          <Link
            className="min-w-0 flex-1 truncate text-base font-semibold hover:underline"
            data-testid="discover-dao-title"
            search={{ action: undefined, author: card.founder ?? undefined }}
            to="/projects/$projectId"
            params={{ projectId: card.projectId }}
          >
            {card.name}
          </Link>
          <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-2xs font-medium text-emerald-700 dark:text-emerald-300">
            DAO
          </span>
        </div>

        {address ? (
          <AddressLine
            address={address}
            chainId={card.chainId}
            label={addressLabel}
            url={card.addressUrl}
          />
        ) : (
          <p className="text-xs text-black/60 dark:text-muted-foreground">
            No network address recorded on this server yet.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5 text-2xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-black/5 px-2 py-0.5 text-black/60 dark:bg-white/10 dark:text-muted-foreground">
            <Users className="h-3 w-3" aria-hidden />
            {card.teamSize === null
              ? "Team not listed"
              : `${card.teamSize} ${card.teamSize === 1 ? "seat" : "seats"}`}
            {card.teamSource === "equity-map" ? " · from its pitch" : ""}
            {card.teamSource === "summon-receipt"
              ? " · set when the project was made"
              : ""}
          </span>
          {card.openRoles.map((role) => (
            <RoleChip filled={false} key={role.slug} role={role} />
          ))}
        </div>

        {card.txUrl ? (
          <a
            className="text-2xs break-all underline"
            href={card.txUrl}
            rel="noopener noreferrer"
            target="_blank"
            title={card.summonTx ?? card.deploymentTx ?? undefined}
          >
            {card.summonTx ? "Setup" : "Deployment"} confirmation{" "}
            {truncatePubkey(card.summonTx ?? card.deploymentTx ?? "")}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}

        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-2xs text-black/70 dark:text-white/70">
          <span className="truncate" title={card.founder ?? undefined}>
            {card.founder ? nameOf(card.founder) : "founder not recorded"}
          </span>
          <span className="shrink-0">{card.sources.join(" · ")}</span>
        </div>

        <div className="flex gap-2">
          <Button asChild className="max-sm:h-11" size="sm" variant="outline">
            <Link
              search={{ action: undefined, author: card.founder ?? undefined }}
              to="/projects/$projectId"
              params={{ projectId: card.projectId }}
            >
              View project
            </Link>
          </Button>
          <Button asChild className="max-sm:h-11" size="sm">
            <Link
              search={{ action: "join", author: card.founder ?? undefined }}
              to="/projects/$projectId"
              params={{ projectId: card.projectId }}
            >
              Join
            </Link>
          </Button>
        </div>
      </Card>
    </li>
  );
}

/**
 * One project as a compact row, for a phone: the name, its stage and one action, instead of a full-width banner with
 * a cover. Same title test id and link as the card, so a row and a card are found the same way.
 */
function DiscoverLaunchRow({
  launch,
  raises,
  summary,
}: {
  launch: Launch;
  raises: boolean;
  summary?: ReactNode;
}) {
  const stage = effectiveStage(launch);
  const contributor = isContributorProject(launch.record);
  const back = canBackLaunch(stage, raises);
  const label = back
    ? "Back this launch"
    : openCardLabel({ contributor, raises });
  return (
    <li data-testid="discover-launch">
      <div className="flex items-center gap-3 rounded-xl border border-border/60 p-3">
        <div className="min-w-0 flex-1 space-y-1">
          <Link
            className="block truncate text-base font-semibold hover:underline"
            data-testid="discover-launch-title"
            params={{ launchId: launch.record.id }}
            search={{
              action: back ? "bid" : undefined,
              author: launch.record.author,
            }}
            to="/launchpad/$launchId"
          >
            {launch.record.name}
          </Link>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StageBadge record={launch.record} stage={stage} />
            {launch.record.category ? (
              <span className="truncate">{launch.record.category}</span>
            ) : null}
          </p>
          {summary}
        </div>
        <Button
          asChild
          className="max-sm:h-11 shrink-0"
          size="sm"
          variant={back ? "default" : "outline"}
        >
          <Link
            params={{ launchId: launch.record.id }}
            search={{
              action: back ? "bid" : undefined,
              author: launch.record.author,
            }}
            to="/launchpad/$launchId"
          >
            {label}
          </Link>
        </Button>
      </div>
    </li>
  );
}

/** The project as a full card (a banner with its cover), for a wider screen. */
function DiscoverLaunchBanner({
  launch,
  raises,
  summary,
}: {
  launch: Launch;
  raises: boolean;
  summary?: ReactNode;
}) {
  const follows = useLaunchFollows();
  const { data: profiles } = useProfiles([launch.record.author]);
  const founder = profiles?.[launch.record.author];
  const stage = effectiveStage(launch);
  const blockHeight = useChainBlockHeight();
  const key = launchCoord(launch.record);
  // A contributor project sold nothing: it is a project to open, not a launch to view.
  const contributor = isContributorProject(launch.record);
  // A contributor-only build lists no DAOs section: the project's own card says it is a DAO, and how it was set up.
  const dao = contributor && !raises ? daoOfLaunch(launch) : null;
  return (
    <li data-testid="discover-launch">
      <LaunchCard
        idea={isIdea(launch.record)}
        funding={effectiveFunding(launch, blockHeight)}
        bids={launch.bids.length}
        followDisabled={!follows.ready || follows.pending}
        followed={follows.followed.has(key)}
        footer={
          <div className="space-y-3">
            {summary}
            {dao ? (
              <p
                className="flex flex-wrap items-center gap-2 text-2xs text-black/70 dark:text-white/70"
                data-testid="discover-launch-dao"
              >
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                  DAO
                </span>
                <ContributorDaoSource
                  chainId={launch.record.chainId ?? null}
                  dao={dao}
                />
              </p>
            ) : null}
            <ProgressBar quietWhenUnknown record={launch.record} />
            {/* A raise that is over stays listed (hiding it would make the
                directory lie by omission), but its CTA must not promise a bid
                the auction will not take — Review-Proven Rule 6. */}
            {canBackLaunch(stage, raises) ? (
              <Button asChild className="max-sm:h-11 w-full" size="sm">
                <Link
                  params={{ launchId: launch.record.id }}
                  search={{ action: "bid", author: launch.record.author }}
                  to="/launchpad/$launchId"
                >
                  Back this launch
                  <ArrowRight aria-hidden className="ml-1 h-3.5 w-3.5" />
                </Link>
              </Button>
            ) : (
              <Button
                asChild
                className="max-sm:h-11 w-full"
                size="sm"
                variant="outline"
              >
                <Link
                  params={{ launchId: launch.record.id }}
                  search={{ action: undefined, author: launch.record.author }}
                  to="/launchpad/$launchId"
                >
                  {openCardLabel({ contributor, raises })}
                  <ArrowRight aria-hidden className="ml-1 h-3.5 w-3.5" />
                </Link>
              </Button>
            )}
          </div>
        }
        founder={
          founder
            ? {
                name: resolveUserName(founder, launch.record.author),
                picture: founder.picture ?? null,
              }
            : undefined
        }
        onToggleFollow={() => follows.toggle(key)}
        record={launch.record}
        stage={stage}
        titleTestId="discover-launch-title"
        updates={launch.updates.length}
      />
    </li>
  );
}

export function DiscoverLaunchCard({
  launch,
  raises,
  summary,
  compact = false,
}: {
  launch: Launch;
  /** Whether this build offers raises (`raisesOffered`): without them nothing offers to back a launch. */
  raises: boolean;
  /** The project's one line and promises kept (`ProjectRecordLine`), shown above the card's action. */
  summary?: ReactNode;
  /** A phone shows the project as a compact row (`DiscoverLaunchRow`) instead of a full-width card. */
  compact?: boolean;
}) {
  return compact ? (
    <DiscoverLaunchRow launch={launch} raises={raises} summary={summary} />
  ) : (
    <DiscoverLaunchBanner launch={launch} raises={raises} summary={summary} />
  );
}

export function DiscoverProjectCard({
  card,
  nameOf,
}: {
  card: ProjectSummary;
  nameOf: (pubkey: string) => string;
}) {
  const joinable = card.openRoles.length > 0;
  return (
    <ProjectCardFrame
      aside={
        <span
          className={
            joinable
              ? "shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-2xs font-medium text-sky-700 dark:text-sky-300"
              : "shrink-0 rounded-full bg-black/5 px-2 py-0.5 text-2xs font-medium text-black/70 dark:bg-white/10 dark:text-white/70"
          }
          data-testid="discover-project-hiring"
        >
          {joinable ? `Hiring · ${card.openRoles.length} open` : "Roles full"}
        </span>
      }
      card={card}
      cardTestId="discover-project"
      nameOf={nameOf}
      titleTestId="discover-project-title"
    >
      {joinable ? (
        <Button asChild className="max-sm:h-11" size="sm">
          <Link
            search={{ action: "join", author: card.founder }}
            to="/projects/$projectId"
            params={{ projectId: card.projectId }}
          >
            Request to join
          </Link>
        </Button>
      ) : (
        <Button asChild className="max-sm:h-11" size="sm" variant="outline">
          <Link
            search={{ action: undefined, author: card.founder }}
            to="/projects/$projectId"
            params={{ projectId: card.projectId }}
          >
            View project
          </Link>
        </Button>
      )}
    </ProjectCardFrame>
  );
}
