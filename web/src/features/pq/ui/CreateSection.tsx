/**
 * Making the agent wallet. Two keys are made in this browser (yours, and a recovery key), the recovery key is handed over as a
 * file, and the wallet is created only once the person ticks "I saved this file". Making it is a few steps in the person's
 * wallet: the key is stored locked before the first one, and a step that stopped part way is finished by pressing Create
 * again (what already went through is not done twice). What the section offers is `lib/card-view.ts`; what the press does is
 * `lib/pq-steps.ts`.
 */

import { RECOVERY_KEY_WORDS } from "@creaton/core/pq/pq-words.ts";
import { useEffect, useId, useRef, useState } from "react";

import { APP_NAME } from "@creaton/core/brand.ts";
import { Button } from "@/shared/ui/button";

import type { PotReady } from "../../pot/ui/PotGate";
import { pqProblem } from "../lib/pq-problem";
import { PotDialog } from "../../pot/ui/PotDialog";
import { createView } from "../lib/card-view";
import {
  type CreateDraft,
  discardDraft,
  makeCreateDraft,
} from "../lib/create-draft";
import { CREATE_WORDS, NOT_READY_WORDS, SECTION } from "../lib/pq-card-words";
import { createBuild } from "../lib/pq-steps";
import { discardPending } from "../lib/wallet-store";
import type { AgentCtx } from "../use-agent-wallet";
import { SaveFileGate } from "./ui-bits";

export function CreateSection({
  ctx,
  ready,
  reading = false,
}: {
  ctx: AgentCtx;
  ready: PotReady;
  /** What was started is being read again: the section stays (so a step's dialog and its sentence stay), Create waits. */
  reading?: boolean;
}) {
  const { pq, numbers, stage, deps } = ctx;
  const draftRef = useRef<CreateDraft | null>(null);
  const [, tick] = useState(0);
  const [saved, setSaved] = useState(false);
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const makeButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Keys that were made and not used are zeroed when the card goes away.
  useEffect(
    () => () => {
      if (draftRef.current) discardDraft(draftRef.current);
      draftRef.current = null;
    },
    [],
  );

  const draft = draftRef.current;
  const view = createView({
    stage,
    draft: draft !== null,
    saved,
    cannot: deps === null ? NOT_READY_WORDS.storageMissing : null,
    reading,
  });
  // The keys are made: focus moves to the file's Save press, the press that took it away being gone.
  const hasDraft = draft !== null;
  useEffect(() => {
    if (hasDraft) saveButton.current?.focus();
  }, [hasDraft]);

  const make = async () => {
    if (making || draftRef.current) return;
    setMaking(true);
    setProblem(null);
    try {
      draftRef.current = await makeCreateDraft({
        read: ctx.chain.read,
        chainId: pq.chainId,
        factory: pq.factory,
        appName: APP_NAME,
      });
      setSaved(false);
    } catch {
      setProblem(CREATE_WORDS.makeFailed);
    } finally {
      setMaking(false);
      tick((n) => n + 1);
    }
  };

  const startAgain = () => {
    if (!ctx.keys) return;
    discardPending(ctx.keys.storage, pq.chainId, numbers.key);
    ctx.reload();
    queueMicrotask(() => makeButton.current?.focus());
  };

  // What the press makes: the keys of this page when it has them, else the earlier press's (a reload finishes the step).
  const record = draft?.record ?? ctx.record;
  const stepWallet = record ? ctx.stepWalletFor(record.account) : null;
  const build =
    open && deps && record && stepWallet
      ? createBuild(deps, {
          wallet: stepWallet,
          record,
          ownerSeed: draft?.ownerSeed ?? null,
        })
      : null;

  const settle = () => {
    // What this browser keeps changed with the press (the record, the key): read it again.
    ctx.reload();
  };

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-2"
      data-testid="agent-create"
    >
      <h4
        className="text-sm font-semibold outline-none"
        id={titleId}
        ref={heading}
        tabIndex={-1}
      >
        {SECTION.create}
      </h4>
      <p className="text-sm">{CREATE_WORDS.intro}</p>
      {view.pending ? (
        <p className="text-sm" data-testid="agent-create-pending">
          {view.startAgain ? CREATE_WORDS.noKey : CREATE_WORDS.pending}
        </p>
      ) : null}
      {reading ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-reading"
          role="status"
        >
          {NOT_READY_WORDS.reading}
        </p>
      ) : null}
      {view.makeKeys ? (
        <Button
          aria-disabled={making}
          className="self-start"
          data-testid="agent-make-keys"
          onClick={() => void make()}
          ref={makeButton}
          size="sm"
          type="button"
        >
          {making ? CREATE_WORDS.making : CREATE_WORDS.makeKeys}
        </Button>
      ) : null}
      {view.startAgain ? (
        <Button
          className="self-start"
          data-testid="agent-start-again"
          onClick={startAgain}
          size="sm"
          type="button"
          variant="outline"
        >
          {CREATE_WORDS.startAgain}
        </Button>
      ) : null}
      {view.file && draft ? (
        <>
          <p className="text-sm" data-testid="agent-keys-made">
            {CREATE_WORDS.keysMade}
          </p>
          <SaveFileGate
            file={draft.file}
            idPrefix="agent-create"
            onSaved={setSaved}
            saved={saved}
            saveLabel={CREATE_WORDS.saveFile}
            saveRef={saveButton}
            savedLabel={CREATE_WORDS.savedBox}
            testId="agent-create-file"
            words={RECOVERY_KEY_WORDS}
          />
        </>
      ) : null}
      {view.file || view.pending ? (
        <>
          {view.why === "save" ? (
            <p
              className="text-sm text-muted-foreground"
              data-testid="agent-create-why"
            >
              {CREATE_WORDS.saveFirst}
            </p>
          ) : view.why && view.why !== "no-key" ? (
            <p className="text-sm" data-testid="agent-create-why" role="alert">
              {view.why}
            </p>
          ) : null}
          {!view.startAgain ? (
            <Button
              className="self-start"
              data-testid="agent-create"
              disabled={!view.createOn}
              onClick={() => setOpen(true)}
              ref={createButton}
              type="button"
            >
              {CREATE_WORDS.create}
            </Button>
          ) : null}
        </>
      ) : null}
      {problem ? (
        <p
          className="text-sm text-destructive"
          data-testid="agent-create-problem"
          role="alert"
        >
          {problem}
        </p>
      ) : null}
      <PotDialog
        account={ready.address}
        action={`pq-create:${pq.chainId}:${record?.account ?? "none"}`}
        build={build}
        chainId={pq.chainId}
        confirmLabel={CREATE_WORDS.confirmLabel}
        description={CREATE_WORDS.dialogDescription}
        done={CREATE_WORDS.done}
        doneEarlier={CREATE_WORDS.doneEarlier}
        lookLabel={CREATE_WORDS.lookLabel}
        onClose={() => {
          setOpen(false);
          settle();
        }}
        onLanded={() => {
          // The wallet is made: the keys of this page are not needed again (the owner's is stored, locked).
          if (draftRef.current) discardDraft(draftRef.current);
          draftRef.current = null;
          setSaved(false);
          settle();
        }}
        onStopped={settle}
        open={open}
        playMoney={numbers.playMoney}
        explain={pqProblem}
        problemAction="pair"
        returnFocus={createButton}
        testId="agent-create-dialog"
        title={CREATE_WORDS.dialogTitle}
        wallet={ready.wallet}
      >
        <p className="text-sm">{CREATE_WORDS.dialogBody}</p>
      </PotDialog>
    </section>
  );
}
