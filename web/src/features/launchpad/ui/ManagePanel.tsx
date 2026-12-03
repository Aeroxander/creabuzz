import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { effectiveStage, hasFounderCommitments } from "../models";
import { useChainBlockHeight } from "@/features/feed/use-feed";
import { networkLabel } from "../chain";
import { stageForLaunch } from "../lib/sale-stage";
import { useAuctionProgress } from "./widgets";
import { planningIsStale } from "../lib/funding";
import { toAtomic } from "../lib/amounts";
import { hasBlockingIssue, validateLaunchParams } from "../lib/launch-params";
import {
  EVIDENCE_HASH_RE,
  TX_HASH_HINT,
  claimReceiptParts,
  isTxHash,
  verdictReceiptParts,
} from "../lib/milestone-receipt";

import {
  useCreateLaunch,
  useLaunch,
  usePublishMirror,
  type CreateLaunchInput,
} from "../use-launches";
import { KIND_LAUNCH_RECEIPT } from "@/shared/constants/kinds";
import { CreateLaunchDialog } from "./CreateLaunchDialog";

import {
  autoFill,
  milestoneChoices,
} from "@creaton/core/launchpad/claim-choices.ts";
import { HashPicker } from "./HashPicker";
import {
  resolveSender,
  SenderPickerControls,
  senderErrorMessage,
  useSenderPicker,
} from "./SenderPicker";
import {
  type OnchainCall,
  planClaimAction,
  planClaimSubmit,
  planVerdictSubmit,
} from "../lib/claim-submit";
import { DaoLaunchPanel } from "./DaoLaunchPanel";
import { GraduationPanel } from "./GraduationPanel";
import { recordToInput } from "../lib/record-input";
import { TrustGraphCuratorPanel } from "./TrustGraphCuratorPanel";

/**
 * Founder workspace: terms, stage machine, danger zone. Each control
 * publishes exactly one signed record republish — nothing fans out silently.
 */
export function ManagePanel({
  launchId,
  author,
  isDeleting,
  onDelete,
}: {
  launchId: string;
  author: string;
  isDeleting: boolean;
  onDelete: () => Promise<void>;
}) {
  const { launch } = useLaunch(launchId, author);
  const blockHeight = useChainBlockHeight();
  const auctionRead = useAuctionProgress(launch?.record).data;
  const save = useCreateLaunch();
  const mirror = usePublishMirror();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [claimId, setClaimId] = useState("");
  const [evidenceHash, setEvidenceHash] = useState("");
  const [txHash, setTxHash] = useState("");
  // The "no manual hashes" layer: every choice on this panel is derived
  // from the wizard's plan rows and this launch's receipts.
  const milestoneChoicesList = milestoneChoices(
    launch?.record.unlocks ?? null,
    launch?.receipts ?? [],
  );
  const [onchainSending, setOnchainSending] = useState(false);
  // The milestone panel's own sender picker (the deploy card keeps its own).
  const milestoneSender = useSenderPicker();
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  /** What the last completed milestone step did — the machine's status leg. */
  const [milestoneStatus, setMilestoneStatus] = useState<string | null>(null);
  /** Destructive stage change: confirmed inline, like the delete below. */
  const [confirmRegress, setConfirmRegress] = useState<"failed" | null>(null);
  /** Open the editor seeded for a relaunch (fresh stage, cleared chain links). */
  const [relaunchSeed, setRelaunchSeed] = useState(false);
  if (!launch) return null;
  const { record } = launch;
  // The sale's stage follows the auction once it exists: a project that launched into its own DAO has nothing left to
  // advance by hand, and the checklist for opening a sale is over.
  const stage = stageForLaunch(
    launch,
    effectiveStage(launch),
    blockHeight,
    auctionRead,
  );
  const saleStarted = Boolean(record.auction);
  const stageIsAutomatic = record.tokenPlan?.mode === "dao" && saleStarted;

  const toInput = (overrides: Partial<CreateLaunchInput> = {}) =>
    recordToInput(record, overrides);

  // A "Planning a raise" left standing past 30 days is probably out of date,
  // and a card that lies about intent is the defect this whole surface exists
  // to prevent (plan §2).
  const planningStale = planningIsStale(
    record.funding,
    record.createdAt,
    Math.floor(Date.now() / 1000),
  );

  /**
   * Relaunch a failed launch: republish the SAME record id (`d`) with a fresh
   * stage and cleared chain links. The community and discussion history keep
   * their identity; the new auction is a new deploy.
   */
  const recordClaim = async () => {
    setMilestoneError(null);
    setMilestoneStatus(null);
    if (!EVIDENCE_HASH_RE.test(evidenceHash.trim())) {
      setMilestoneError(
        "The evidence fingerprint must be 64 letters and digits (0 to 9 and a to f).",
      );
      return;
    }
    if (!isTxHash(txHash)) {
      setMilestoneError(TX_HASH_HINT);
      return;
    }
    try {
      await mirror.mutateAsync({
        kind: KIND_LAUNCH_RECEIPT,
        author: record.author,
        launchId: record.id,
        ...claimReceiptParts({
          claimId: claimId.trim(),
          evidenceHash: evidenceHash.trim().toLowerCase(),
          tx: txHash.trim(),
        }),
      });
      setMilestoneStatus("The submission is posted to the feed.");
    } catch (err) {
      setMilestoneError(
        err instanceof Error
          ? err.message
          : "Couldn't record the submission. Try again.",
      );
    }
  };

  const recordVerdict = async (approve: boolean) => {
    setMilestoneError(null);
    setMilestoneStatus(null);
    if (!isTxHash(txHash)) {
      setMilestoneError(TX_HASH_HINT);
      return;
    }
    try {
      await mirror.mutateAsync({
        kind: KIND_LAUNCH_RECEIPT,
        author: record.author,
        launchId: record.id,
        ...verdictReceiptParts({
          claimId: claimId.trim(),
          verdict: approve ? "approve" : "reject",
          tx: txHash.trim(),
        }),
      });
      setMilestoneStatus(
        approve ? "Verdict recorded: approve." : "Verdict recorded: reject.",
      );
    } catch (err) {
      setMilestoneError(
        err instanceof Error
          ? err.message
          : "Couldn't record the verdict. Try again.",
      );
    }
  };

  /**
   * The onchain half of the record flow (token-lifecycle-design.md): submit
   * the claim or the verdict to the launch's ClaimStake / VerifierSet through
   * the resolved sender, then prefill the settlement hash for the receipt.
   * Falls back to plain error copy when the launch is not wired onchain yet —
   * the mirror-only flow still applies then.
   */
  const submitOnchain = async (
    kind:
      | "claim"
      | "fund"
      | "verdict-approve"
      | "verdict-reject"
      | "settle"
      | "payout",
  ) => {
    setMilestoneError(null);
    setMilestoneStatus(null);
    setOnchainSending(true);
    try {
      let calls: OnchainCall[] | null = null;
      if (kind === "claim" || kind === "fund") {
        const row = record.unlocks?.milestones.find(
          (m) => m.claim === claimId.trim(),
        );
        const plan = row
          ? planClaimSubmit({
              record,
              row,
              evidenceHash: evidenceHash.trim(),
            })
          : null;
        calls =
          kind === "claim"
            ? plan
              ? [plan.call]
              : null
            : (plan?.fundCalls ?? null);
      } else if (kind === "settle" || kind === "payout") {
        const call = planClaimAction(record, claimId.trim(), kind);
        calls = call ? [call] : null;
      } else {
        const call = planVerdictSubmit(
          record,
          claimId.trim(),
          kind === "verdict-approve",
        );
        calls = call ? [call] : null;
      }
      if (!calls) {
        setMilestoneError(
          kind === "fund" && record.claimStake && !record.token
            ? "Link this project's token address first, then set the payout aside."
            : "This project can't hold milestone payments yet. Link its milestone contracts on its project page first.",
        );
        return;
      }
      const sender = resolveSender(milestoneSender);
      const result = await sender.sendCalls(calls);
      if (!isTxHash(result.txHash)) {
        throw new Error(
          "The request was sent but no confirmation ID came back. Check the record before you try again.",
        );
      }
      setTxHash(result.txHash); // prefill for the receipt
      setMilestoneStatus("Sent. The confirmation ID above is filled in.");
    } catch (err) {
      setMilestoneError(
        senderErrorMessage(err, "Your submission was not sent. Try again."),
      );
    } finally {
      setOnchainSending(false);
    }
  };

  const handleRelaunch = () => {
    // Open the editor seeded from the record but reset to a fresh start:
    // stage back to draft, and the chain links cleared so the founder links
    // the new deployment rather than reusing a dead one.
    setRelaunchSeed(true);
    setEditOpen(true);
  };

  const handleSave = async (input: CreateLaunchInput) => {
    try {
      await save.mutateAsync(input);
      toast.success("Launch updated.");
      setEditOpen(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Couldn't save your changes. Try again.",
      );
    }
  };

  /**
   * Forward stages only, and never out of a terminal one.
   *
   * `failed` is not the step after `graduated`; the list was a single ordered
   * array, so a graduated launch offered "Advance to failed" with no
   * confirmation and no way back.
   */
  const order = ["draft", "review", "live", "funding", "graduated"] as const;
  const terminal = record.stage === "graduated" || record.stage === "failed";
  const next =
    terminal || stageIsAutomatic
      ? undefined
      : order[order.indexOf(record.stage as (typeof order)[number]) + 1];

  /**
   * Founder commitments the record must carry before the launch leaves
   * `review` for `live`: a real story, a bound discussion channel, and a
   * committed budget. Numeric validity makes a deployable auction; these make
   * an investor able to judge the person running it (the MetaDAO funnel
   * lesson: qualification is the product).
   */
  const founderReady = hasFounderCommitments(record);

  /**
   * What is set and what is still missing.
   *
   * A founder publishing terms cannot see which of them the chain will need, so
   * the gaps that block a deployment are listed here rather than discovered by a
   * reverting constructor.
   */
  const readiness: Array<{ label: string; ok: boolean; hint: string }> = [
    {
      label: "Sale terms",
      ok: !hasBlockingIssue(
        validateLaunchParams({
          supply: (toAtomic(record.tokenPlan?.supply) ?? 0n) * 10n ** 18n,
          floorPrice: toAtomic(record.floorPrice) ?? 0n,
          tickSpacing: toAtomic(record.tickSpacing) ?? 0n,
          requiredCurrencyRaised: toAtomic(record.requiredRaised) ?? 0n,
          budget: toAtomic(record.budget) ?? 0n,
          startBlock: 0n,
          endBlock: 0n,
          claimBlock: 0n,
          steps: [],
        }).filter(
          (issue) =>
            issue.field !== "steps" &&
            issue.field !== "endBlock" &&
            issue.field !== "claimBlock",
        ),
      ),
      hint: "The price needs adjusting: open Edit terms to see which field.",
    },
    {
      label: "The token",
      ok: Boolean(record.token || record.tokenPlan),
      hint: "Create the token your backers will receive, or link one you already made.",
    },
    {
      label: "The sale itself",
      ok: Boolean(record.auction),
      hint: "Start the sale so backers have somewhere to put their money.",
    },
    {
      label: "Where the money goes",
      ok: Boolean(record.treasury),
      hint: "The account that receives the raise and holds what you keep.",
    },
    {
      label: "A place to talk",
      ok: record.channels.length > 0,
      hint: "Pick the chat room where backers and the team talk.",
    },
    {
      label: "About the team",
      ok: founderReady,
      hint: "A longer story, how often you will post updates, and a chat room let backers judge the team, not just the numbers.",
    },
  ];
  const open = readiness.filter((item) => !item.ok).length;

  return (
    <div className="grid max-w-3xl grid-cols-1 gap-4">
      {planningStale ? (
        <Card className="border-amber-500/40 p-4" data-testid="funding-nudge">
          <h2 className="text-base font-semibold">
            Your plans may have changed
          </h2>
          <p className="mt-1 text-sm text-black/60 dark:text-muted-foreground">
            This project has said it is planning a raise for over a month.
            Update the funding status so people reading the card see the plan as
            it is now.
          </p>
          <Button className="mt-3" onClick={() => setEditOpen(true)} size="sm">
            Update funding status
          </Button>
        </Card>
      ) : null}
      {saleStarted ? null : (
        <Card className="p-4" data-testid="launch-readiness">
          <h2 className="text-base font-semibold">Before the sale can open</h2>
          <p className="mt-1 text-sm text-black/60 dark:text-muted-foreground">
            {open === 0
              ? "Everything is ready."
              : `${open} step${open === 1 ? "" : "s"} still open.`}
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {readiness.map((item) => (
              <li className="flex items-start gap-2 text-sm" key={item.label}>
                <span
                  aria-hidden="true"
                  className={item.ok ? "text-emerald-600" : "text-amber-600"}
                >
                  {item.ok ? "✓" : "•"}
                </span>
                <span>
                  <span className="font-medium">{item.label}</span>
                  <span className="sr-only">
                    {item.ok ? ": set" : ": open"}
                  </span>
                  {!item.ok ? (
                    <span className="block text-xs text-black/60 dark:text-muted-foreground">
                      {item.hint}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-4">
        <h2 className="text-base font-semibold">Terms and status</h2>
        <p className="mt-1 text-sm text-black/60 dark:text-muted-foreground">
          Stage: {stage} ·{" "}
          {record.admission === "community"
            ? "Open to the community"
            : "Curated list of bidders"}{" "}
          ·{" "}
          {record.chainId && Number.isFinite(Number(record.chainId))
            ? `on ${networkLabel(Number(record.chainId))}`
            : "not on a network yet"}
        </p>
        {stageIsAutomatic ? (
          <p className="mt-1 text-xs text-black/60 dark:text-muted-foreground">
            This follows the sale on the network, so there is nothing to advance
            by hand.
          </p>
        ) : null}
        {confirmRegress === "failed" ? (
          <div className="mt-2 flex flex-wrap gap-2" role="alert">
            <span className="text-xs text-red-700 dark:text-red-400">
              Marking the launch failed is permanent from here.
            </span>
            <Button
              disabled={save.isPending}
              onClick={() => {
                setConfirmRegress(null);
                void handleSave(toInput({ stage: "failed" }));
              }}
              size="sm"
              variant="destructive"
            >
              Confirm failure
            </Button>
            <Button
              onClick={() => setConfirmRegress(null)}
              size="sm"
              variant="outline"
            >
              Keep as is
            </Button>
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={() => setEditOpen(true)} size="sm" variant="outline">
            Edit terms
          </Button>
          {next ? (
            <Button
              disabled={save.isPending || (next === "live" && !founderReady)}
              onClick={() =>
                void handleSave(
                  toInput({ stage: next as CreateLaunchInput["stage"] }),
                )
              }
              size="sm"
              variant="outline"
            >
              {next === "live" && !founderReady
                ? "Add founder commitments first"
                : `Advance to ${next}`}
            </Button>
          ) : null}
          {record.stage !== "failed" ? (
            stageIsAutomatic ? null : (
              <Button
                disabled={save.isPending}
                onClick={() => setConfirmRegress("failed")}
                size="sm"
                variant="ghost"
              >
                Mark as failed
              </Button>
            )
          ) : (
            <Button
              data-testid="launch-relaunch"
              disabled={save.isPending}
              onClick={() => handleRelaunch()}
              size="sm"
              variant="outline"
            >
              Relaunch this launch
            </Button>
          )}
        </div>
      </Card>
      <section aria-labelledby="expert-tools" className="flex flex-col gap-2">
        <h2 className="mt-2 text-sm font-semibold" id="expert-tools">
          Expert tools
        </h2>
        <p className="text-xs text-black/60 dark:text-muted-foreground">
          Most projects never need these. They are here for the people who run
          the sale's contracts and the trust scores.
        </p>
        <Card className="p-4" data-testid="launch-graduation">
          <h2 className="text-base font-semibold">When the sale ends</h2>
          <p className="mt-1 text-sm text-black/60 dark:text-muted-foreground">
            If the sale reaches its goal, the money goes to the project, part of
            the supply is set aside so people can trade it, and any tokens that
            did not sell are returned. If it falls short, every bid is refunded.
          </p>
          <details className="mt-2 text-xs text-black/60 dark:text-muted-foreground">
            <summary className="cursor-pointer select-none">
              How the money moves
            </summary>
            <p className="mt-1">
              A contract set up with the sale does all of this; nobody,
              including the founder, handles the money in between. The set-aside
              supply is released only to the trading pool the project has on
              record. If the pool never appears, the project can take it back.
              Each step is a public record anyone can look up, and that is what
              counts: this page only describes it.
            </p>
          </details>
        </Card>
        <details
          className="rounded-xl border border-black/15 px-3 py-2 dark:border-white/15"
          data-testid="launch-advanced-milestones"
        >
          <summary className="cursor-pointer text-sm font-medium select-none text-black dark:text-white">
            Milestone verdicts
            <span className="ml-2 text-xs font-normal text-black/60 dark:text-muted-foreground">
              for people who settle milestone submissions
            </span>
          </summary>
          <div className="mt-3" data-testid="launch-milestones">
            <h2 className="text-base font-semibold">Milestone verdicts</h2>
            <p className="mt-1 text-sm text-black/60 dark:text-muted-foreground">
              Reviewers settle a milestone submission on the network. Here you
              post that submission and your verdict to the project&apos;s feed,
              with the confirmation ID of the step that settled it, so people
              can check it. A post without that ID won&apos;t go through. If the
              post and the network ever disagree, the network is right.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <HashPicker
                id="claim-id"
                label="Submission ID"
                onValueChange={(v) => {
                  setClaimId(v);
                  // One dropdown drives the rest: known evidence + tx follow
                  // the claim; unknown values stay empty (never guessed).
                  const fill = autoFill(milestoneChoicesList, v);
                  if (fill.evidenceHash) setEvidenceHash(fill.evidenceHash);
                  if (fill.txHash) setTxHash(fill.txHash);
                }}
                options={milestoneChoicesList.claimOptions}
                placeholder="milestone-1"
                testId="claim-id"
                value={claimId}
              />
              <HashPicker
                id="evidence-hash"
                label="Evidence fingerprint"
                onValueChange={setEvidenceHash}
                options={milestoneChoicesList.evidenceByClaim[claimId] ?? []}
                placeholder="64 letters and digits, with no 0x"
                testId="evidence-hash"
                value={evidenceHash}
              />
              <HashPicker
                id="milestone-tx"
                label="Settlement confirmation ID"
                onValueChange={setTxHash}
                options={milestoneChoicesList.txByClaim[claimId] ?? []}
                placeholder="0x followed by 64 letters and digits"
                testId="milestone-tx"
                value={txHash}
              />
              <div className="mt-1 flex flex-wrap gap-2">
                <Button
                  data-testid="record-claim"
                  disabled={
                    claimId.trim() === "" ||
                    !EVIDENCE_HASH_RE.test(evidenceHash.trim()) ||
                    !isTxHash(txHash) ||
                    mirror.isPending
                  }
                  onClick={() => void recordClaim()}
                  size="sm"
                  type="button"
                >
                  Record submission
                </Button>
                <Button
                  data-testid="verdict-approve"
                  disabled={
                    claimId.trim() === "" ||
                    !isTxHash(txHash) ||
                    mirror.isPending
                  }
                  onClick={() => void recordVerdict(true)}
                  size="sm"
                  variant="outline"
                  type="button"
                >
                  Verdict: approve
                </Button>
                <Button
                  data-testid="verdict-reject"
                  disabled={
                    claimId.trim() === "" ||
                    !isTxHash(txHash) ||
                    mirror.isPending
                  }
                  onClick={() => void recordVerdict(false)}
                  size="sm"
                  variant="outline"
                  type="button"
                >
                  Verdict: reject
                </Button>
              </div>
              <div className="mt-1">
                <SenderPickerControls
                  state={milestoneSender}
                  testIdPrefix="milestone-"
                />
              </div>
              <div className="mt-1 flex flex-wrap gap-2">
                <Button
                  data-testid="submit-claim-onchain"
                  disabled={
                    onchainSending ||
                    claimId.trim() === "" ||
                    !EVIDENCE_HASH_RE.test(evidenceHash.trim())
                  }
                  onClick={() => void submitOnchain("claim")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Send submission
                </Button>
                <Button
                  data-testid="attest-approve"
                  disabled={onchainSending || claimId.trim() === ""}
                  onClick={() => void submitOnchain("verdict-approve")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Send approval
                </Button>
                <Button
                  data-testid="attest-reject"
                  disabled={onchainSending || claimId.trim() === ""}
                  onClick={() => void submitOnchain("verdict-reject")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Send rejection
                </Button>
              </div>
              <p className="mt-2 text-xs text-black/60 dark:text-muted-foreground">
                After the submission is sent, the project sets its payout aside.
                Once enough reviewers approve it, anyone can settle it, and the
                contributor then collects the payout.
              </p>
              <div className="mt-1 flex flex-wrap gap-2">
                <Button
                  data-testid="fund-claim-onchain"
                  disabled={
                    onchainSending ||
                    claimId.trim() === "" ||
                    !EVIDENCE_HASH_RE.test(evidenceHash.trim())
                  }
                  onClick={() => void submitOnchain("fund")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Set payout aside
                </Button>
                <Button
                  data-testid="settle-claim-onchain"
                  disabled={onchainSending || claimId.trim() === ""}
                  onClick={() => void submitOnchain("settle")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Settle
                </Button>
                <Button
                  data-testid="payout-claim-onchain"
                  disabled={onchainSending || claimId.trim() === ""}
                  onClick={() => void submitOnchain("payout")}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Collect payout
                </Button>
              </div>
              {milestoneStatus ? (
                <p
                  className="mt-1 text-sm text-emerald-700 dark:text-emerald-400"
                  role="status"
                >
                  <span data-testid="milestone-status">{milestoneStatus}</span>
                </p>
              ) : null}
              {milestoneError ? (
                <SignRecovery
                  className="mt-1"
                  message={milestoneError}
                  messageTestId="milestone-error"
                  testId="milestone-sign-recovery"
                />
              ) : null}
            </div>
          </div>
        </details>
        <details
          className="rounded-xl border border-black/15 px-3 py-2 dark:border-white/15"
          data-testid="launch-advanced-trustgraph"
        >
          <summary className="cursor-pointer text-sm font-medium select-none text-black dark:text-white">
            Trust scores
            <span className="ml-2 text-xs font-normal text-black/60 dark:text-muted-foreground">
              for the person who publishes this community's scores
            </span>
          </summary>
          <div className="mt-3">
            <TrustGraphCuratorPanel />
          </div>
        </details>
      </section>

      {record.tokenPlan?.mode === "dao" ? (
        <DaoLaunchPanel
          launch={launch}
          // Propagate the publish error so the run can offer a retry, and keep every field the record holds.
          // The launch starts a real sale, so the record says it is live (the founder's commitments are asked for on the
          // way to launching, and the auction is open to bids whatever this label says).
          onLink={(link) =>
            save.mutateAsync(
              toInput({
                ...link,
                stage:
                  record.stage === "draft" || record.stage === "review"
                    ? "live"
                    : record.stage,
              }),
            )
          }
        />
      ) : null}

      {/* Graduation for any launch with an auction: one made by the launch kit, or one deployed by hand before D150
          (a minted or imported token). Minting a token or deploying an auction by hand is no longer offered. */}
      {record.auction ? <GraduationPanel launch={launch} /> : null}

      <Card className="border-red-500/30 p-4">
        <h2 className="text-base font-semibold text-red-600">Danger zone</h2>
        <p className="mt-1 text-sm text-black/60 dark:text-muted-foreground">
          Removes the launch from the directory. Nothing that already happened
          on the network is changed.
        </p>
        {confirmDelete ? (
          <div className="mt-2 flex gap-2">
            <Button
              disabled={isDeleting}
              onClick={() => void onDelete()}
              size="sm"
              variant="destructive"
            >
              {isDeleting ? "Removing…" : "Confirm removal"}
            </Button>
            <Button
              onClick={() => setConfirmDelete(false)}
              size="sm"
              variant="outline"
            >
              Keep
            </Button>
          </div>
        ) : (
          <Button
            className="mt-2"
            onClick={() => setConfirmDelete(true)}
            size="sm"
            variant="destructive"
          >
            Remove launch
          </Button>
        )}
      </Card>

      {editOpen ? (
        <CreateLaunchDialog
          initial={
            relaunchSeed
              ? {
                  ...toInput(),
                  stage: "draft",
                  auction: "",
                  token: "",
                  treasury: "",
                  // A relaunch is a NEW auction: the old window belongs to the
                  // dead deployment, so it is dropped rather than inherited.
                  startBlock: undefined,
                  endBlock: undefined,
                  claimBlock: undefined,
                }
              : toInput()
          }
          relaunchNote={
            relaunchSeed
              ? "This republishes the same launch record. The community and history stay. Link a new auction when it deploys."
              : undefined
          }
          isCreating={save.isPending}
          onCreate={handleSave}
          onClose={() => {
            setEditOpen(false);
            setRelaunchSeed(false);
          }}
        />
      ) : null}
    </div>
  );
}
