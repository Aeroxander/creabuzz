import { reportReadFailure } from "../chain";
import type { ChallengeIntent } from "../lib/challenge";
import { existingUserPubkey } from "@/shared/lib/identity";
import type { SponsorIntent } from "../lib/sponsor";
import { useContributions } from "../use-contributions";
import { SuggestedWork } from "./SuggestedWork";
import { UnreadableVotesNote } from "./UnreadableVotesNote";
import { PendingWordsNote } from "./PendingWordsNote";
import { WaysToHelp } from "./WaysToHelp";
import { useEffect, useMemo, useRef, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { formatAtomic } from "../lib/amounts";
import { isContributorProject } from "../lib/funding";
import type { Launch } from "../models";
import {
  type OpenWorkArea,
  openWorkAreas,
  recordSources,
} from "../lib/ways-to-help";
import { useWorkProposals } from "../use-work-proposals";
import { useWalletSend } from "../use-wallet-send";
import { useMilestoneLock, useRecordEvents, useWork } from "../use-work";
import { useDecisionContext, useDecisions } from "../use-decisions";
import { mayOfferVote, openVoteFor } from "../lib/proposal-gate";
import { knownTitles } from "../lib/work-titles";
import { FailureNote, WalletStrip } from "./account-widgets";
import { useEvidencePackets } from "../use-evidence";
import { lockKindOf, useChallengeLock } from "../use-challenge-lock";
import { useWalletLabels } from "../use-wallet-labels";
import { FileClaimCard } from "./FileClaimCard";
import { AgreedRewardsSection } from "./AgreedRewardsSection";
import { useAgreements } from "../use-agreements";
import { ChallengeLockedCard } from "./ChallengeLockedCard";
import { LockedSharesCard } from "./LockedSharesCard";
import { AllowanceNote } from "./AllowanceNote";
import { useWorkBounties } from "../use-work-bounties";
import { WorkAreaBounties } from "./WorkAreaBounties";
import { HowItWorks } from "./HowItWorks";
import { PanelUnreadableNote } from "./PanelUnreadableNote";
import { BondNote } from "./BudgetFigures";
import { useReviewReasons } from "../use-review-reasons";
import { nextMoment, refreshDelay } from "../lib/work-refresh";
import { DecisionHelp } from "./ClaimSideNotes";

import { MandateCard } from "./MandateCard";
/**
 * The work a project's DAO has set aside money or Shares for: its budgets, the projects inside them and the claims
 * people have filed. Each claim says what happens to it next and who does it, and the connected wallet gets the
 * button for the step that is theirs (review it, finish it, take the payout, take it on as a project manager).
 *
 * The DAO's own votes (a new budget, a project, an award) are made on the Decisions tab, and this page points there
 * wherever one is the next step.
 */
export function WorkTab({
  launch,
  dao,
  onOpenDecisions,
  onChallenge,
  onSponsor,
  onOpenDecision,
  focusClaim,
}: {
  launch: Launch;
  dao: string;
  focusClaim?: { id: string; mandate: string };
  /** Go to the Decisions tab, where the DAO's votes are opened. */
  onOpenDecisions?: () => void;
  /** Go to the Decisions tab with the form for doubting (or unwinding) one claim already filled in. */
  onChallenge?: (intent: ChallengeIntent) => void;
  /** Someone is putting a suggestion to a vote (D84): open "Approve a work area" filled in from it. */
  onSponsor?: (intent: SponsorIntent) => void;
  /** Open one decision on the Decisions tab (a suggestion's vote, once it is open). */
  onOpenDecision?: (decisionId: string) => void;
}) {
  const { wallet, gate, busy, failure, send, sendBatch } = useWalletSend(
    launch,
    dao,
  );
  const work = useWork(dao, wallet.address);
  // The agreed-reward lane each budget carries: offers, their exact terms and the one step open now.
  const agreements = useAgreements(launch, dao, wallet.address, work.data);
  const agreementLanes =
    agreements.data?.state === "ready" ? agreements.data.lanes : null;
  // When and in which transaction each paid claim was paid out (the same read the Track record tab uses).
  const payouts = useRecordEvents(dao, work.data);
  const context = useDecisionContext(dao);
  // Who may open a vote, and the votes already open (a suggestion being voted on says so).
  const decisions = useDecisions(dao, wallet.address);
  // A freeze or unwind is offered only to a signed-in person with a wallet that may open a vote: never to a visitor.
  const offerVote = mayOfferVote(decisions.data, {
    signedIn: existingUserPubkey() !== null,
    wallet: wallet.address,
  });
  const lock = useMilestoneLock(dao, wallet.address, work.data);
  // Money people put behind work areas (N1), when this build names a bounty contract for the project's network.
  const bounties = useWorkBounties(
    launch.record.chainId ?? null,
    dao,
    wallet.address,
    work.data,
  );
  const challengeLock = useChallengeLock(dao);
  const lockKind = lockKindOf(dao, challengeLock);
  // What contributors published for their claims: the text a reviewer reads before judging.
  const evidence = useEvidencePackets(launch);
  // Names for the wallets on this page: people on this server who bound that wallet to their account.
  const people = useMemo(
    () =>
      (work.data?.mandates ?? []).flatMap((m) => [
        ...m.reviewers.map((r) => r.address),
        ...m.claims.map((c) => c.record.contributor),
        ...m.projects.map((p) => p.record.manager),
      ]),
    [work.data],
  );
  const labelOf = useWalletLabels(people);
  const contributions = useContributions(dao);
  const approvedProjects = useMemo(
    () =>
      (work.data?.mandates ?? []).flatMap((m) =>
        m.projects.map((p) => ({
          projectId: p.approved.projectId,
          checkHash: p.approved.checkHash,
        })),
      ),
    [work.data],
  );
  // Ways to help: the open work areas, each with its words when someone published words that hash to its check.
  const proposals = useWorkProposals(
    launch.record.chainId ?? null,
    dao,
    approvedProjects,
  );
  // A work area made from a suggestion reads by the suggestion's title.
  const titles = useMemo(
    () => knownTitles(proposals.rows, approvedProjects),
    [proposals.rows, approvedProjects],
  );
  const areas = useMemo(
    () =>
      work.data
        ? openWorkAreas(
            work.data,
            [
              ...recordSources(launch.record.workAreas),
              ...evidence.areaWords,
              ...proposals.rows.map((row) => ({
                text: row.check,
                id: row.projectId,
              })),
            ],
            titles,
          )
        : [],
    [
      work.data,
      launch.record.workAreas,
      evidence.areaWords,
      proposals.rows,
      titles,
    ],
  );
  // The work area someone chose to submit work for: the submit form opens on it, its words filled in.
  const [picked, setPicked] = useState<{
    area: OpenWorkArea;
    at: number;
  } | null>(null);
  const areaMoney = (area: OpenWorkArea) => {
    const mandate = work.data?.mandates.find(
      (m) => m.address.toLowerCase() === area.mandate,
    );
    const currency = mandate?.currency;
    return currency?.decimalsKnown
      ? `${formatAtomic(area.moneyLeft, currency.decimals, { maxFractionDigits: 2 })} ${currency.symbol}`.trim()
      : `${area.moneyLeft.toString()} raw units`;
  };
  // One card per work area: an open one's money and forecasts are on its Open work card, and its budget lists the rest.
  const openKeys = useMemo(
    () => new Set(areas.map((area) => `${area.mandate}:${area.id}`)),
    [areas],
  );
  const bountyFor = (area: OpenWorkArea) => {
    const mandate = work.data?.mandates.find(
      (m) => m.address.toLowerCase() === area.mandate,
    );
    const project = mandate?.projects.find(
      (p) => p.id.toLowerCase() === area.id,
    );
    if (!mandate || !project) return null;
    return (
      <WorkAreaBounties
        busy={busy}
        chainId={launch.record.chainId ?? null}
        chainTime={work.data?.chainTime ?? 0}
        gate={gate}
        labelOf={labelOf}
        mandate={mandate}
        onSend={send}
        project={project}
        read={bounties.data}
        wallet={wallet.address}
      />
    );
  };
  // Who reviewed each claim, and the reasons published for turning work down, checked against the chain.
  const reviews = useReviewReasons(evidence.reasons, payouts.data);
  // Everything the claims show, read again: the claims, what was published for them, and who reviewed them.
  const refreshAll = () => {
    void work.refetch();
    evidence.refetch();
    void payouts.refetch();
  };
  const refreshRef = useRef(refreshAll);
  refreshRef.current = refreshAll;
  // Coming back to the page (a phone woken, another tab left) reads it again: reviews and steps move while nobody looks.
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - last < 15_000) return;
      last = Date.now();
      refreshRef.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);
  // A claim's challenge window or deadline passes without a transaction: read the page again just after.
  const nextChange = work.data ? nextMoment(work.data) : null;
  const chainTimeNow = work.data?.chainTime ?? 0;
  useEffect(() => {
    if (nextChange === null) return;
    const delay = refreshDelay(nextChange, chainTimeNow);
    if (delay === null) return;
    const timer = window.setTimeout(() => refreshRef.current(), delay);
    return () => window.clearTimeout(timer);
  }, [nextChange, chainTimeNow]);
  // A failed read is said in plain words on the page; the node's own text goes to the error report instead.
  useEffect(() => {
    if (work.error) reportReadFailure("work-read", work.error);
  }, [work.error]);
  const focusedClaim = useRef<string | null>(null);
  useEffect(() => {
    const focusKey = focusClaim
      ? `${focusClaim.mandate}:${focusClaim.id}`
      : null;
    if (!focusClaim || !work.data || focusedClaim.current === focusKey) return;
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(
        `claim-${focusClaim.mandate}-${focusClaim.id}`,
      );
      element?.scrollIntoView({ block: "center" });
      element?.focus({ preventScroll: true });
      if (element) focusedClaim.current = focusKey;
    });
    return () => cancelAnimationFrame(frame);
  }, [focusClaim, work.data]);

  return (
    <div className="flex flex-col gap-4" data-testid="work-tab">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold">Work</h2>
          <Button
            data-testid="work-refresh"
            disabled={work.isFetching}
            onClick={refreshAll}
            size="sm"
            type="button"
            variant="ghost"
          >
            <RefreshCw aria-hidden className="h-3.5 w-3.5" />
            {work.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
        {isContributorProject(launch.record) ? (
          <div className="mt-3">
            <HowItWorks />
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            Pick open work, do it, and submit it here.
          </p>
        )}
        <AllowanceNote
          awardsOnlyShown={isContributorProject(launch.record)}
          dao={dao}
          now={work.data?.chainTime ?? Math.floor(Date.now() / 1000)}
          shares={context.data?.shares ?? null}
        />
        {/* A wallet matters once someone has an account: a visitor is asked to make one first, further down. */}
        {existingUserPubkey() ? (
          <WalletStrip testIdPrefix="work" wallet={wallet} />
        ) : null}
        {gate && wallet.address ? (
          <p
            className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
            data-testid="work-gate"
            role="status"
          >
            {gate}
          </p>
        ) : null}
      </Card>

      <PendingWordsNote launch={launch} />

      {work.data ? (
        <WaysToHelp
          areas={areas}
          extra={bountyFor}
          labelOf={labelOf}
          money={areaMoney}
          onPick={(area) => setPicked({ area, at: Date.now() })}
          launch={launch}
          truncated={work.data.truncated}
        />
      ) : null}

      <UnreadableVotesNote decisions={decisions.data?.decisions ?? []} />
      <SuggestedWork
        approved={approvedProjects}
        chainId={launch.record.chainId ?? null}
        dao={dao}
        onSeeVote={onOpenDecision}
        onSponsor={onSponsor}
        power={decisions.data}
        totalShares={contributions.data?.totalShares ?? null}
        voteFor={(row) => openVoteFor(decisions.data?.decisions ?? [], row)}
      />

      {lock.data && wallet.address ? (
        lockKind === "challenge" && challengeLock.data ? (
          <ChallengeLockedCard launch={launch} view={challengeLock.data} />
        ) : lockKind !== "panel" ? (
          // Not known yet, or could not be read: the team's claim flow belongs to a panel, so it is not offered until it is
          // known that this is one.
          <Card
            className="p-4 text-sm text-muted-foreground"
            data-testid="locked-shares-rule-unknown"
          >
            {lockKind === "unreadable"
              ? "Could not read how this project's milestones are judged just now, so your locked team Shares are not shown. Reload to try again."
              : "Reading how this project's milestones are judged…"}
          </Card>
        ) : (
          <LockedSharesCard
            busy={busy}
            gate={gate}
            launch={launch}
            lock={lock.data}
            work={work.data}
            onSend={send}
            wallet={wallet.address}
          />
        )
      ) : null}

      {work.isLoading ? (
        <Card className="p-4 text-sm text-muted-foreground">
          Reading the work from the network…
        </Card>
      ) : work.isError ? (
        <Card className="p-4">
          <FailureNote
            message="Couldn't read the work from the project's network just now. Try again in a minute."
            testId="work-error"
          />
          <Button
            className="mt-2"
            onClick={() => void work.refetch()}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </Card>
      ) : work.data && work.data.mandates.length === 0 ? (
        <Card className="p-4 text-sm" data-testid="work-empty">
          <p>
            Nothing has been set aside for work yet. A vote of the project's
            holders sets up a work budget: a limit on the Shares and money that
            can be awarded for work.
          </p>
          <DecisionHelp onOpenDecisions={onOpenDecisions} />
        </Card>
      ) : (
        <>
          {work.data?.truncated ? (
            <p className="text-sm text-muted-foreground" role="status">
              This project has more work than is shown here. The newest is
              listed.
            </p>
          ) : null}
          <AgreedRewardsSection
            areas={areas}
            busy={busy}
            dao={dao}
            failed={agreements.isError}
            gate={gate}
            labelOf={labelOf}
            launch={launch}
            loading={
              agreements.isLoading ||
              (agreements.data === undefined && !agreements.isError)
            }
            mandates={work.data?.mandates ?? []}
            onRetry={() => void agreements.refetch()}
            onSendBatch={sendBatch}
            read={agreements.data}
            titles={titles}
            wallet={wallet.address}
          />
          <FileClaimCard
            areas={areas}
            picked={picked}
            launch={launch}
            busy={busy}
            gate={gate}
            mandates={work.data?.mandates ?? []}
            onSendBatch={sendBatch}
            wallet={wallet.address}
          />
          <PanelUnreadableNote work={work.data} />
          <BondNote mandates={work.data?.mandates ?? []} />
          {work.data?.mandates.map((mandate) => (
            <MandateCard
              agreementsLane={
                agreementLanes?.get(mandate.address.toLowerCase()) ?? null
              }
              bounties={bounties.data}
              busy={busy}
              chainTime={work.data?.chainTime ?? 0}
              dao={dao}
              gate={gate}
              key={mandate.address}
              launch={launch}
              mandate={mandate}
              onChallenge={onChallenge}
              onOpenDecisions={onOpenDecisions}
              evidence={evidence}
              labelOf={labelOf}
              onRefresh={refreshAll}
              reviewOf={reviews.reviewOf}
              onSend={send}
              onSendBatch={sendBatch}
              openKeys={openKeys}
              titles={titles}
              offerVote={offerVote}
              payouts={payouts.data}
              payoutsUnread={payouts.isError && !payouts.data}
              wallet={wallet.address}
              passkeyKeys={
                wallet.kind === "passkey" ? wallet.passkeyKeys : null
              }
            />
          ))}
          <DecisionHelp onOpenDecisions={onOpenDecisions} />
        </>
      )}
      {failure ? <FailureNote message={failure} testId="work-failure" /> : null}
    </div>
  );
}
