/**
 * "Lost your key?": choose the recovery file, new keys are made here, a new recovery file is saved (the tick is the gate),
 * and the recovery starts. It waits first (a day on a test network), so one that was not asked for can be cancelled by the
 * owner's key, and once the wait is over anyone may finish it. Starting, cancelling and finishing never wait on the grants'
 * history. What the section offers is `lib/card-view.ts` (`recoveryView`).
 */

import { RECOVERY_KEY_WORDS } from "@creaton/core/pq/pq-words.ts";
import type { AccountState } from "@creaton/core/pq/pq-reads.ts";
import { useEffect, useId, useRef, useState } from "react";

import { APP_NAME } from "@creaton/core/brand.ts";
import { Button } from "@/shared/ui/button";

import { focusLost } from "../../pot/lib/read-failure";
import { pqProblem } from "../lib/pq-problem";
import { PotDialog } from "../../pot/ui/PotDialog";
import type { PotReady } from "../../pot/ui/PotGate";
import { recoveryView } from "../lib/card-view";
import {
  discardDraft,
  makeRecoveryDraft,
  type RecoveryDraft,
} from "../lib/create-draft";
import { RECOVERY_WORDS_CARD, SECTION } from "../lib/pq-card-words";
import {
  recoveryCancelBuild,
  recoveryFinishBuild,
  recoveryStartBuild,
} from "../lib/pq-steps";
import { parseRecoveryFile, recoverySeedFor } from "../lib/recovery-file";
import type { AgentCtx } from "../use-agent-wallet";
import { FieldProblem, readSmallFile, SaveFileGate } from "./ui-bits";

type Dialog = "start" | "cancel" | "finish";

export function RecoverySection({
  ctx,
  ready,
  account,
  state,
  now,
}: {
  ctx: AgentCtx;
  ready: PotReady;
  account: string;
  state: AccountState;
  /** The chain's time at the last read of the wallet. */
  now: number;
}) {
  const { pq, numbers, deps } = ctx;
  const id = useId();
  // The recovery key from the chosen file, and the new keys made for the recovery: held only while this section needs them.
  const seedRef = useRef<Uint8Array | null>(null);
  const draftRef = useRef<RecoveryDraft | null>(null);
  const [, tick] = useState(0);
  const [saved, setSaved] = useState(false);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const finishButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const drop = () => {
    seedRef.current?.fill(0);
    seedRef.current = null;
    if (draftRef.current) discardDraft(draftRef.current);
    draftRef.current = null;
    setSaved(false);
    tick((n) => n + 1);
  };
  // Keys held here are zeroed when the card goes away.
  useEffect(
    () => () => {
      seedRef.current?.fill(0);
      if (draftRef.current) discardDraft(draftRef.current);
    },
    [],
  );

  const view = recoveryView({
    account: state,
    now,
    keyHeld: ctx.keyHeld,
    fileOk: seedRef.current !== null,
    draft: draftRef.current !== null,
    saved,
  });
  const hasDraft = draftRef.current !== null;
  useEffect(() => {
    if (hasDraft) saveButton.current?.focus();
  }, [hasDraft]);

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    drop();
    const text = await readSmallFile(file, 32_768);
    if (text === null) {
      setFileProblem(RECOVERY_WORDS_CARD.fileFailed);
      return;
    }
    const found = recoverySeedFor(parseRecoveryFile(text), {
      account,
      chain: pq.chainId,
      recoveryKeyHash: state.recoveryKeyHash,
    });
    if (!found.ok) {
      setFileProblem(found.words);
      return;
    }
    setFileProblem(null);
    seedRef.current = found.seed;
    draftRef.current = makeRecoveryDraft({
      chainId: pq.chainId,
      account,
      appName: APP_NAME,
    });
    tick((n) => n + 1);
  };

  const stepWallet = ctx.stepWalletFor(account);
  const seed = seedRef.current;
  const draft = draftRef.current;
  const build =
    !deps || !stepWallet
      ? null
      : dialog === "start" && seed && draft
        ? recoveryStartBuild(deps, stepWallet, {
            recoverySeed: seed,
            newOwnerSeed: draft.newOwnerSeed,
            newRecoverySeed: draft.newRecoverySeed,
          })
        : dialog === "cancel"
          ? recoveryCancelBuild(deps, stepWallet)
          : dialog === "finish"
            ? recoveryFinishBuild(deps, stepWallet)
            : null;
  const titles = {
    start: RECOVERY_WORDS_CARD.startTitle,
    cancel: RECOVERY_WORDS_CARD.cancelTitle,
    finish: RECOVERY_WORDS_CARD.finishTitle,
  } as const;
  const confirms = {
    start: RECOVERY_WORDS_CARD.startConfirm,
    cancel: RECOVERY_WORDS_CARD.cancel,
    finish: RECOVERY_WORDS_CARD.finish,
  } as const;
  const descriptions = {
    start: RECOVERY_WORDS_CARD.startDescription,
    cancel: RECOVERY_WORDS_CARD.cancelDescription,
    finish: RECOVERY_WORDS_CARD.finishDescription,
  } as const;
  const sentences = {
    start: RECOVERY_WORDS_CARD.startBody,
    cancel: RECOVERY_WORDS_CARD.cancelSentence,
    finish: RECOVERY_WORDS_CARD.finishSentence,
  } as const;
  const opener = {
    start: startButton,
    cancel: cancelButton,
    finish: finishButton,
  } as const;
  // The press that opened the dialog, kept after it closed: focus goes back to it while it is still there, else to the heading.
  const last = useRef<Dialog>("start");
  if (dialog) last.current = dialog;
  const shown = dialog ?? last.current;
  const back = {
    get current() {
      return opener[last.current].current ?? heading.current;
    },
  };

  // A step that landed takes its own press away once the wallet is read again, after the dialog gave focus back to it: focus
  // then goes to the heading, not lost on the page. Only a change in which presses are offered looks.
  const landed = useRef(false);
  const offered = `${view.startOffered}-${view.cancelOn}-${view.finishOn}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `offered` is what says the presses changed.
  useEffect(() => {
    if (!landed.current) return;
    landed.current = false;
    if (focusLost(document.activeElement, document.body))
      heading.current?.focus();
  }, [offered]);

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2"
      data-testid="agent-recovery"
    >
      <h4
        className="text-sm font-semibold outline-none"
        id={`${id}-title`}
        ref={heading}
        tabIndex={-1}
      >
        {SECTION.recovery}
      </h4>
      <p className="text-sm">{RECOVERY_WORDS_CARD.intro}</p>
      {view.waiting ? (
        <p
          className="text-sm"
          data-testid="agent-recovery-waiting"
          role="status"
        >
          {view.waiting}
        </p>
      ) : null}
      {view.cancelOn ? (
        <Button
          className="self-start"
          data-testid="agent-recovery-cancel"
          onClick={() => setDialog("cancel")}
          ref={cancelButton}
          size="sm"
          type="button"
          variant="outline"
        >
          {RECOVERY_WORDS_CARD.cancel}
        </Button>
      ) : view.waiting && !ctx.keyHeld ? (
        <p className="text-sm" data-testid="agent-recovery-no-key">
          {RECOVERY_WORDS_CARD.noKeyHere}
        </p>
      ) : null}
      {view.finishOn ? (
        <Button
          className="self-start"
          data-testid="agent-recovery-finish"
          onClick={() => setDialog("finish")}
          ref={finishButton}
          size="sm"
          type="button"
        >
          {RECOVERY_WORDS_CARD.finish}
        </Button>
      ) : null}
      {view.startOffered ? (
        <>
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor={`${id}-file`}>
              {RECOVERY_WORDS_CARD.chooseFile}
            </label>
            <input
              accept=".json,application/json"
              aria-describedby={fileProblem ? `${id}-file-problem` : undefined}
              aria-invalid={fileProblem ? true : undefined}
              data-testid="agent-recovery-file"
              id={`${id}-file`}
              onChange={(event) => void chooseFile(event.target.files?.[0])}
              type="file"
            />
            <FieldProblem
              id={`${id}-file-problem`}
              testId="agent-recovery-file-problem"
              words={fileProblem ?? undefined}
            />
          </div>
          {draft ? (
            <>
              <p className="text-sm" data-testid="agent-recovery-chosen">
                {RECOVERY_WORDS_CARD.chosen}
              </p>
              <SaveFileGate
                file={draft.file}
                idPrefix="agent-recovery"
                onSaved={setSaved}
                saved={saved}
                saveLabel={RECOVERY_WORDS_CARD.newFile}
                saveRef={saveButton}
                savedLabel={RECOVERY_WORDS_CARD.savedBox}
                testId="agent-recovery-new-file"
                words={RECOVERY_KEY_WORDS}
              />
              {saved ? null : (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid="agent-recovery-why"
                >
                  {RECOVERY_WORDS_CARD.saveFirst}
                </p>
              )}
            </>
          ) : null}
          <Button
            className="self-start"
            data-testid="agent-recovery-start"
            disabled={!view.startOn}
            onClick={() => setDialog("start")}
            ref={startButton}
            size="sm"
            type="button"
          >
            {RECOVERY_WORDS_CARD.start}
          </Button>
        </>
      ) : null}
      <PotDialog
        account={ready.address}
        action={`pq-recovery-${shown}:${pq.chainId}:${account}`}
        build={build}
        chainId={pq.chainId}
        confirmLabel={confirms[shown]}
        description={descriptions[shown]}
        done={
          shown === "start"
            ? "The recovery is started. It waits first; finish it from this page when the wait is over."
            : shown === "cancel"
              ? "The recovery is cancelled. Nothing changed."
              : "The recovery is done. The new keys now run the wallet, and every earlier grant has ended."
        }
        lookLabel={RECOVERY_WORDS_CARD.lookLabel}
        onClose={() => setDialog(null)}
        onLanded={() => {
          // The recovery file's key and the new keys are not needed after a step that landed (the new owner key is kept,
          // locked, beside the old one).
          if (shown === "start") drop();
          landed.current = true;
          ctx.reload();
        }}
        onStopped={() => ctx.reload()}
        open={dialog !== null}
        playMoney={numbers.playMoney}
        explain={pqProblem}
        problemAction="pair"
        returnFocus={back}
        testId="agent-recovery-dialog"
        title={titles[shown]}
        wallet={ready.wallet}
      >
        <p className="text-sm" data-testid="agent-recovery-sentence">
          {sentences[shown]}
        </p>
      </PotDialog>
    </section>
  );
}
