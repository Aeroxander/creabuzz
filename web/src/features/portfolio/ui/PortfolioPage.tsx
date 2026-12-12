/**
 * "Your projects" (the page at `/portfolio`). First the record: the projects you started, help and follow, each with
 * its last update, how its promises stand, its open requests for help and what needs you now (`YourProjects`). No
 * price, amount or return is on that part. What you backed and the Shares you hold stay below it, as they were.
 *
 * Your Shares in projects' pots follow, each row read from the chain with Take out on it (`features/pot/ui/YourSharesList`),
 * and only then what you hold in an old pool ("Projects you back"), which shows only where a project in view has one.
 *
 * Below the record:
 *
 * Two kinds of stake, side by side: money you put into raises (read from the
 * chain, per wallet you bid from) and work a reviewer accepted (read from the
 * server under the review rule). Neither decays: your points only grow, and
 * your share moves only because everyone else's does.
 *
 * A contributor-only build (`raisesOffered()` false) calls it "Your work": the
 * project Shares you earned come first, nothing is about backing, and the
 * points card stays out of the way once you hold Shares and have no points.
 */
import { Link } from "@tanstack/react-router";
import {
  Briefcase,
  CircleCheck,
  Clock,
  Hourglass,
  Lock,
  PieChart,
  Star,
  Wallet as WalletIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { recordSaleCurrency } from "@/features/launchpad/chain";
import {
  courtAddress,
  daoLaunchKit,
  defaultChainPreset,
} from "@/features/launchpad/chain-config";
import { formatAtomic, formatMoney } from "@/features/launchpad/lib/amounts";
import { isContributorProject } from "@/features/launchpad/lib/funding";
import { moneyOffered } from "@/features/launchpad/lib/money-offered";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { effectiveStage, type Launch } from "@/features/launchpad/models";
import { useLaunches } from "@/features/launchpad/use-launches";
import { Figure } from "@/features/launchpad/ui/Figure";
import {
  ProgressBar,
  StageBadge,
  useAuctionProgress,
} from "@/features/launchpad/ui/widgets";
import { KIND_CONTRIBUTION_RECORD } from "@/shared/constants/kinds";
import { existingUserPubkey } from "@/shared/lib/identity";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Chip } from "@/shared/ui/chip";
import { MoreInfo } from "@/shared/ui/more-info";
import { WaitingOnYou } from "@/features/feed/ui/WaitingOnYou";
import {
  YourSharesList,
  yourSharesListShown,
} from "@/features/pot/ui/YourSharesList";
import {
  LibraryMount,
  libraryOffered,
} from "@/features/access/ui/LibraryMount";
import { PageHeader, SectionHeader } from "@/shared/ui/PageHeader";
import { errorMessage, QueryError } from "@/shared/ui/query-error";

import { describeAge } from "../lib/holdings";
import { formatShare, raiseShare } from "../lib/portfolio";
import {
  type BackedRaise,
  type HeldInDao,
  MAX_BIDS_PER_OWNER,
  MAX_RAISES_CHECKED,
  useBacking,
  useBackingAsksWallet,
  useHoldings,
  useWorkStanding,
} from "../use-portfolio";
import { needAccountTo } from "@/features/identity/lib/account-copy";
import { ProjectsYouBack } from "./ProjectsYouBack";
import { YourProjects } from "./YourProjects";

/** AppToken supply is minted with 18 decimals. */
const TOKEN_DECIMALS = 18;

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function Muted({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p className="text-sm text-muted-foreground" data-testid={testId}>
      {children}
    </p>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="flex flex-col gap-3"
      data-testid={id}
    >
      <SectionHeader title={<span id={`${id}-heading`}>{title}</span>} />
      {children}
    </section>
  );
}

type Wallet = ReturnType<typeof useBacking>["wallet"];

/**
 * The one place a person connects a wallet on this page. The page shows it once, where the raises or the Shares would
 * be; what a wallet is sits behind one info button.
 */
function WalletCard({ wallet, testId }: { wallet: Wallet; testId: string }) {
  return (
    <Card className="flex flex-col items-start gap-3 p-4" data-testid={testId}>
      <Chip icon={WalletIcon}>No wallet connected</Chip>
      <MoreInfo label="What a wallet is">
        Raises you back and the Shares you hold are kept in a wallet: an app
        that holds your money and proves it is you.
      </MoreInfo>
      {wallet.hasProvider ? (
        <Button
          disabled={wallet.connecting}
          onClick={() => void wallet.connect()}
          size="sm"
        >
          {wallet.connecting ? "Connecting…" : "Connect wallet"}
        </Button>
      ) : (
        <Link className="text-sm underline" to="/launchpad">
          Browse launches
        </Link>
      )}
      {wallet.error ? (
        <p className="text-xs text-red-700 dark:text-red-300" role="alert">
          {wallet.error}
        </p>
      ) : null}
    </Card>
  );
}

function LaunchLink({ launch }: { launch: Launch }) {
  return (
    <Link
      className="min-w-0 flex-1 truncate text-base font-semibold hover:underline"
      params={{ launchId: launch.record.id }}
      search={{ action: undefined, author: launch.record.author }}
      to="/launchpad/$launchId"
    >
      {launch.record.name}
    </Link>
  );
}

function WorkSection({
  holdsShares,
  onlyWithPoints = false,
}: {
  holdsShares: boolean;
  /**
   * Shown only to someone who already has points: a contributor-only build earns Shares for project work, and its
   * community task board is not open to members, so a card pointing a newcomer there would lead nowhere.
   */
  onlyWithPoints?: boolean;
}) {
  const me = existingUserPubkey();
  const work = useWorkStanding();
  // Points are a second reward, for community work boards: someone who holds project Shares and has never earned a
  // point is not shown an empty card about them above the Shares they did earn.
  const noPoints =
    work.data !== undefined &&
    work.data.accepted === 0 &&
    work.data.waiting === 0;
  if (holdsShares && noPoints) return null;
  if (onlyWithPoints && (!me || work.data === undefined || noPoints))
    return null;
  let body: ReactNode;
  if (!me) {
    body = <Muted>{needAccountTo("start earning credit for your work")}</Muted>;
  } else if (work.isLoading) {
    body = <Muted>Adding up your work…</Muted>;
  } else if (work.error || !work.data) {
    body = (
      <QueryError
        description="The server did not answer, so your work can't be added up right now."
        error={work.error}
        kinds={[KIND_CONTRIBUTION_RECORD]}
        message={errorMessage(work.error)}
        onRetry={() => void work.refetch()}
        relayUrl={relayWsUrl()}
        testId="portfolio-work-error"
        title="Couldn't load your work"
      />
    );
  } else {
    const standing = work.data;
    body = (
      <Card className="flex flex-col gap-3 p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Figure
            icon={Star}
            label="Points"
            testId="portfolio-work-points-tile"
            value={standing.points.toLocaleString()}
            valueTestId="portfolio-work-points"
          />
          <Figure
            icon={PieChart}
            label="Of all accepted work"
            testId="portfolio-work-share-tile"
            value={formatShare(standing.share)}
            valueTestId="portfolio-work-share"
          />
          <Figure
            icon={CircleCheck}
            label="Accepted"
            testId="portfolio-work-accepted"
            value={String(standing.accepted)}
          />
          <Figure
            icon={Hourglass}
            label="Waiting for review"
            testId="portfolio-work-waiting"
            value={String(standing.waiting)}
          />
        </div>
        <MoreInfo label="How points work">
          Points are not Shares in any project. Finish a task on your
          community's work board and submit it; once a reviewer accepts it, it
          counts here. Points never expire. Your share only shrinks when others
          keep contributing and you don't.
        </MoreInfo>
        {standing.partial ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Only the most recent records were counted, so older work may be
            missing from these totals.
          </p>
        ) : null}
      </Card>
    );
  }
  return (
    <Section id="portfolio-work" title="Your community points">
      {body}
    </Section>
  );
}

function RaiseRow({ raise }: { raise: BackedRaise }) {
  const { launch, summary } = raise;
  const progress = useAuctionProgress(launch.record);
  const live = progress.data?.source === "rpc" ? progress.data : null;
  const share = raiseShare(summary.committed, live ? live.raised : null);
  const symbol = launch.record.tokenPlan?.symbol ?? "tokens";
  return (
    <li>
      <Card className="flex flex-col gap-2 p-4" data-testid="portfolio-raise">
        <div className="flex items-start gap-2">
          <LaunchLink launch={launch} />
          <StageBadge record={launch.record} stage={effectiveStage(launch)} />
        </div>
        <p className="text-sm">
          You put in{" "}
          <span className="font-semibold tabular-nums">
            {formatMoney(summary.committed, recordSaleCurrency(launch.record))}
          </span>
          {share !== null ? (
            <>
              {" "}
              (<span className="tabular-nums">{formatShare(share)}</span> of the
              raise)
            </>
          ) : null}
        </p>
        <p className="text-xs text-muted-foreground">
          {summary.tokens > 0n
            ? `${formatAtomic(summary.tokens, TOKEN_DECIMALS, {
                symbol,
                maxFractionDigits: 2,
              })} received · `
            : ""}
          {[
            summary.open > 0
              ? `${plural(summary.open, "bid")} still in the sale`
              : null,
            summary.exited > 0
              ? `${plural(summary.exited, "bid")} settled`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {raise.partial ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Counts your first {MAX_BIDS_PER_OWNER} bids per wallet here; the
            launch page shows them all.
          </p>
        ) : null}
        <ProgressBar record={launch.record} />
      </Card>
    </li>
  );
}

function BackingSection() {
  const backing = useBacking();
  const { wallet } = backing;
  let body: ReactNode;
  if (backing.findingWallets) {
    body = <Muted>Looking for your wallets…</Muted>;
  } else if (backing.owners.length === 0) {
    body = <WalletCard testId="portfolio-backing-no-wallet" wallet={wallet} />;
  } else if (backing.error) {
    body = (
      <Card className="flex flex-col items-start gap-2 p-4">
        <p
          className="text-sm text-red-700 dark:text-red-300"
          data-testid="portfolio-backing-error"
          role="alert"
        >
          Couldn't check your bids right now.
        </p>
        <Button onClick={backing.retry} size="sm" variant="outline">
          Try again
        </Button>
      </Card>
    );
  } else if (!backing.data) {
    body = <Muted>Checking your bids…</Muted>;
  } else {
    const { raises, failed, unchecked } = backing.data;
    // Nothing backed, nothing that failed to read and no cut list: the section is not shown, rather than saying "none" here.
    if (
      raises.length === 0 &&
      failed.length === 0 &&
      unchecked === 0 &&
      !backing.passkeyFailed
    )
      return null;
    body = (
      <>
        {raises.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {raises.map((raise) => (
              <RaiseRow key={raise.launch.record.eventId} raise={raise} />
            ))}
          </ul>
        ) : null}
        {failed.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-300"
            data-testid="portfolio-backing-failed"
            role="status"
          >
            <span>
              Couldn't check your bids in{" "}
              {failed.map((l) => l.record.name).join(", ")}.
            </span>
            <Button onClick={backing.retry} size="sm" variant="outline">
              Try again
            </Button>
          </div>
        ) : null}
        {unchecked > 0 ? (
          <p className="text-xs text-muted-foreground">
            Only the {MAX_RAISES_CHECKED} newest raises were checked.
          </p>
        ) : null}
      </>
    );
  }
  return (
    <Section id="portfolio-backing" title="Raises you backed">
      {body}
      {backing.passkeyFailed && !backing.findingWallets ? (
        <div
          className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-300"
          data-testid="portfolio-passkey-failed"
          role="status"
        >
          <span>
            Couldn't look up your passkey account, so raises you backed with it
            aren't shown.
          </span>
          <Button onClick={backing.retry} size="sm" variant="outline">
            Try again
          </Button>
        </div>
      ) : null}
    </Section>
  );
}

function HoldingRow({ held }: { held: HeldInDao }) {
  const { launch } = held;
  // A contributor project's Shares are called Shares everywhere else in the app, never by their ticker.
  const symbol = isContributorProject(launch.record)
    ? "Shares"
    : launch.record.tokenPlan?.symbol;
  const free = held.balance - held.locked;
  return (
    <li>
      <Card className="flex flex-col gap-2 p-4" data-testid="portfolio-holding">
        <div className="flex items-start gap-2">
          <LaunchLink launch={launch} />
        </div>
        <p
          className="text-2xl font-bold tabular-nums"
          data-testid="portfolio-holding-shares"
        >
          {formatAtomic(held.balance, TOKEN_DECIMALS, {
            symbol,
            maxFractionDigits: 0,
          })}
        </p>
        <p className="flex flex-wrap gap-1.5">
          <Chip icon={Clock}>
            Held for{" "}
            <span data-testid="portfolio-holding-age">
              {describeAge(held.age)}
            </span>
          </Chip>
        </p>
        {held.locked > 0n ? (
          <p
            className="flex gap-1.5 text-xs text-amber-800 dark:text-amber-300"
            data-testid="portfolio-holding-locked"
          >
            <Lock aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>
              {formatAtomic(held.locked, TOKEN_DECIMALS, {
                maxFractionDigits: 0,
              })}{" "}
              of them are locked until milestones are reached
              {free > 0n
                ? `; ${formatAtomic(free, TOKEN_DECIMALS, { maxFractionDigits: 0 })} are free`
                : ""}
              .
            </span>
          </p>
        ) : null}
      </Card>
    </li>
  );
}

function HoldingsSection({
  holdings,
  walletShownAbove = false,
}: {
  holdings: ReturnType<typeof useHoldings>;
  /** True when the wallet card already sits above this section on the page: it is shown once, not twice. */
  walletShownAbove?: boolean;
}) {
  const { wallet } = holdings;
  let body: ReactNode;
  if (holdings.owners.length === 0) {
    // With the wallet card above, there is nothing to show here yet: the section waits for the card's connection.
    if (walletShownAbove) return null;
    body = <WalletCard testId="portfolio-holdings-no-wallet" wallet={wallet} />;
  } else if (holdings.error) {
    body = (
      <Card className="flex flex-col items-start gap-2 p-4">
        <p
          className="text-sm text-red-700 dark:text-red-300"
          data-testid="portfolio-holdings-error"
          role="alert"
        >
          Couldn't check what you hold right now.
        </p>
        <Button onClick={holdings.retry} size="sm" variant="outline">
          Try again
        </Button>
      </Card>
    );
  } else if (!holdings.data) {
    body = <Muted>Checking what you hold…</Muted>;
  } else {
    const { held, failed, unchecked } = holdings.data;
    // No Shares held, nothing that failed to read and no cut list: the card is hidden, not an empty "you hold none".
    if (held.length === 0 && failed.length === 0 && unchecked === 0)
      return null;
    body = (
      <>
        {held.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {held.map((h) => (
              <HoldingRow held={h} key={`${h.dao}-${h.owner}`} />
            ))}
          </ul>
        ) : null}
        {failed.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-2 text-sm text-amber-700 dark:text-amber-300"
            data-testid="portfolio-holdings-failed"
            role="status"
          >
            <span>
              Couldn't check what you hold in{" "}
              {failed.map((l) => l.record.name).join(", ")}.
            </span>
            <Button onClick={holdings.retry} size="sm" variant="outline">
              Try again
            </Button>
          </div>
        ) : null}
        {unchecked > 0 ? (
          <p className="text-xs text-muted-foreground">
            Only the {MAX_RAISES_CHECKED} newest projects were checked.
          </p>
        ) : null}
      </>
    );
  }
  return (
    <Section id="portfolio-holdings" title="Project Shares you hold">
      {body}
      {wallet.error && holdings.owners.length === 0 ? (
        <p className="text-xs text-red-700 dark:text-red-300" role="alert">
          {wallet.error}
        </p>
      ) : null}
    </Section>
  );
}

/**
 * Raises are shown where this server lists a sale, or this build offers one; a contributor-only server has neither, and a
 * contributor-only build shows none even when another build published a sale to the same server.
 */
function useRaisesHere(): boolean {
  const launches = useLaunches();
  return (
    raisesOffered() &&
    (daoLaunchKit(defaultChainPreset().chainId) !== null ||
      (launches.data ?? []).some((launch) => Boolean(launch.record.auction)))
  );
}

export function PortfolioPage() {
  const raises = useRaisesHere();
  // Where raises are shown, the backing card's Connect stands in for the list's only while that card shows it: with a
  // passkey account, or a wallet on another network, it shows none, and the list must ask (or say switch) itself.
  const backingAsksWallet = useBackingAsksWallet();
  const holdings = useHoldings();
  const holdsShares = (holdings.data?.held.length ?? 0) > 0;
  const money = moneyOffered();
  // Your Shares asks for the wallet above: the old holdings card does not ask a second time.
  const potList = yourSharesListShown();
  return (
    <div
      className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8"
      data-testid="portfolio-page"
    >
      <PageHeader
        description="Projects you started, help and follow, and how each is keeping its promises."
        title={
          <span className="flex items-center gap-2">
            <Briefcase aria-hidden className="h-5 w-5" /> Your projects
          </span>
        }
      />
      {/* The record comes first: the projects you started, help and follow. No price, amount or return is on it. */}
      <YourProjects />
      {/* Shares held in a project's pot, read from the chain, with Take out on each, wherever the build names a pot network.
          Where raises are shown and their card asks for the wallet, this list waits for it quietly; elsewhere it asks. */}
      <YourSharesList walletAskedElsewhere={raises && backingAsksWallet} />
      {/* What you bought or were given, until when, and your subscriptions, for a build that sells. */}
      {libraryOffered() ? <LibraryMount /> : null}
      {/* What you hold in an old pool, when the build offers it and a project in view has one: after the pot's group. */}
      <ProjectsYouBack />
      {raises ? (
        <>
          <WorkSection holdsShares={holdsShares} />
          <BackingSection />
          <HoldingsSection holdings={holdings} walletShownAbove />
        </>
      ) : (
        <>
          {/* What is waiting on a contributor leads (nothing shows when nothing waits); what they earned follows. Points
              for community task boards show only to someone who has them. */}
          <WaitingOnYou />
          {/* Where the build can make no Shares (no sales, no investing, no contributor kit) there is nothing to hold
              and no wallet to ask for; someone who does hold Shares still sees them. */}
          {money || holdsShares ? (
            <HoldingsSection holdings={holdings} walletShownAbove={potList} />
          ) : null}
          <WorkSection holdsShares={holdsShares} onlyWithPoints />
        </>
      )}
      <CourtSection />
    </div>
  );
}

/** The court (N7), where people stake CREATE to judge disputes about work: shown where this build names one. */
function CourtSection() {
  if (!courtAddress(defaultChainPreset().chainId)) return null;
  return (
    <section className="flex flex-col gap-3" data-testid="portfolio-court">
      <SectionHeader title="Judging" />
      <Card className="flex flex-col items-start gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {/* The deposit is a cost at stake: it stays visible beside the action, the mechanics one tap away. */}
          <Chip tone="warning">Deposit needed</Chip>
          <MoreInfo label="How judging works">
            Put down a deposit of CREATE, the court's deposit token, to be
            picked as a juror on disputes about work. Jurors who vote with the
            final ruling are paid.
          </MoreInfo>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link to="/court">Open the court</Link>
        </Button>
      </Card>
    </section>
  );
}
