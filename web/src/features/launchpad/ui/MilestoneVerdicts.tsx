import { useState } from "react";

import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { KIND_LAUNCH_RECEIPT } from "@/shared/constants/kinds";
import { Button } from "@/shared/ui/button";
import {
  autoFill,
  milestoneChoices,
} from "@creaton/core/launchpad/claim-choices.ts";

import {
  type OnchainCall,
  planClaimAction,
  planClaimSubmit,
  planVerdictSubmit,
} from "../lib/claim-submit";
import {
  EVIDENCE_HASH_RE,
  TX_HASH_HINT,
  claimReceiptParts,
  isTxHash,
  verdictReceiptParts,
} from "../lib/milestone-receipt";
import type { Launch } from "../models";
import { usePublishMirror } from "../use-launches";
import { HashPicker } from "./HashPicker";
import {
  resolveSender,
  SenderPickerControls,
  senderErrorMessage,
  useSenderPicker,
} from "./SenderPicker";

/**
 * Milestone verdicts: post a milestone submission and its verdict to the project's feed, and send the submission, the
 * verdict, the payout set aside, the settlement and the payout on the network. Part of the sale's own settings
 * (`ManagePanel`), and drawn on its own for a pot project that also ran an old sale, so its submissions can still be
 * settled and paid out.
 */
export function MilestoneVerdicts({ launch }: { launch: Launch }) {
  const { record } = launch;
  const mirror = usePublishMirror();
  const [claimId, setClaimId] = useState("");
  const [evidenceHash, setEvidenceHash] = useState("");
  const [txHash, setTxHash] = useState("");
  // The "no manual hashes" layer: every choice on this panel is derived
  // from the wizard's plan rows and this launch's receipts.
  const milestoneChoicesList = milestoneChoices(
    launch.record.unlocks ?? null,
    launch.receipts,
  );
  const [onchainSending, setOnchainSending] = useState(false);
  // The milestone panel's own sender picker (the deploy card keeps its own).
  const milestoneSender = useSenderPicker();
  const [milestoneError, setMilestoneError] = useState<string | null>(null);
  /** What the last completed milestone step did — the machine's status leg. */
  const [milestoneStatus, setMilestoneStatus] = useState<string | null>(null);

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

  return (
    <details
      className="rounded-xl border border-foreground/15 px-3 py-2"
      data-testid="launch-advanced-milestones"
    >
      <summary className="cursor-pointer text-sm font-medium select-none text-foreground">
        Milestone verdicts
        <span className="ml-2 text-xs font-normal text-muted-foreground">
          for people who settle milestone submissions
        </span>
      </summary>
      <div className="mt-3" data-testid="launch-milestones">
        <h2 className="text-base font-semibold">Milestone verdicts</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Reviewers settle a milestone submission on the network. Here you post
          that submission and your verdict to the project&apos;s feed, with the
          confirmation ID of the step that settled it, so people can check it. A
          post without that ID won&apos;t go through. If the post and the
          network ever disagree, the network is right.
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
                claimId.trim() === "" || !isTxHash(txHash) || mirror.isPending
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
                claimId.trim() === "" || !isTxHash(txHash) || mirror.isPending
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
          <p className="mt-2 text-xs text-muted-foreground">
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
  );
}
