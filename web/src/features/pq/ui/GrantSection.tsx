/**
 * The grant form: the agent's key (pasted, or chosen as the file the agent saved), who it may pay, the most for one payment,
 * the most in all, the last day, and a name for the grant. A summary is shown before signing and the ceiling (what the
 * wallet holds plus what is free today, less what other grants may still spend) is never offered past. Problems are said
 * under the field they belong to. The grant's name is chosen once and kept, so a press that is repeated names the same grant.
 */

import { useId, useRef, useState } from "react";

import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

import { pqProblem } from "../lib/pq-problem";
import { PotDialog } from "../../pot/ui/PotDialog";
import type { PotReady } from "../../pot/ui/PotGate";
import { grantView, reviewWords } from "../lib/grant-view";
import { parseAgentKey } from "@creaton/core/pq/agent-key.ts";
import {
  GRANT_FORM,
  LIST_WORDS,
  NOT_READY_WORDS,
  PREPARE_WORDS,
  SECTION,
} from "../lib/pq-card-words";
import { chainNow } from "../lib/pq-read";
import { grantBuild } from "../lib/pq-steps";
import {
  clearGrantName,
  readGrantName,
  rememberGrantName,
  saveGrantName,
} from "../lib/wallet-store";
import type { AccountState } from "@creaton/core/pq/pq-reads.ts";
import type { AgentCtx } from "../use-agent-wallet";
import { FieldProblem, readSmallFile, ReadFailed } from "./ui-bits";

const EMPTY = {
  recipients: "",
  perPayment: "",
  total: "",
  endDay: "",
  agentKey: "",
};

export function GrantSection({
  ctx,
  ready,
  account,
  held,
  state,
}: {
  ctx: AgentCtx;
  ready: PotReady;
  /** The wallet's address. */
  account: string;
  held: bigint;
  state: AccountState;
}) {
  const { pq, numbers, deps, keys, history, freeToday } = ctx;
  const id = useId();
  const [form, setForm] = useState(EMPTY);
  // The name kept from an earlier press that did not finish, so the retry is the same grant.
  const [name, setName] = useState(
    () =>
      (keys ? readGrantName(keys.storage, pq.chainId, account) : null) ?? "",
  );
  const [tried, setTried] = useState(false);
  const [reviewNow, setReviewNow] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [given, setGiven] = useState<{ name: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLTextAreaElement>(null);
  const set = (field: keyof typeof EMPTY, value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    setProblem(null);
  };

  // The ceiling counts what the other grants may still spend: it is judged only on a full read of them.
  const reading = history === null || freeToday === null;
  const incomplete = history !== null && !history.complete;
  const walletOf = (now: number) => ({
    account,
    dollar: numbers.contracts.dollar,
    ownerKeyHash: state.ownerKeyHash,
    recoveryKeyHash: state.recoveryKeyHash,
    held,
    freeToday: freeToday ?? 0n,
    rows: history?.rows ?? [],
    now,
  });
  const view = grantView({
    form,
    name,
    wallet: walletOf(reviewNow ?? ctx.wallet?.now ?? 0),
    tried,
  });
  const describe = (field: string, extra?: string) => {
    const ids = [
      view.problems[field as keyof typeof view.problems]
        ? `${id}-${field}-problem`
        : null,
      extra ?? null,
    ].filter(Boolean);
    return ids.length > 0 ? ids.join(" ") : undefined;
  };

  const review = async () => {
    if (checking || reading || incomplete) return;
    setTried(true);
    setProblem(null);
    setChecking(true);
    let now: number;
    try {
      // The chain's own clock, not the browser's: the grant starts now and ends at the end of the chosen day.
      now = await chainNow(ctx.logs);
    } catch {
      setProblem(PREPARE_WORDS.failed);
      return;
    } finally {
      setChecking(false);
    }
    setReviewNow(now);
    const judged = grantView({
      form,
      name,
      wallet: walletOf(now),
      tried: true,
    });
    if (!judged.reviewOn || !keys) {
      firstField.current?.focus();
      return;
    }
    try {
      saveGrantName(keys.storage, pq.chainId, account, name);
    } catch {
      setProblem(PREPARE_WORDS.failed);
      return;
    }
    setOpen(true);
  };

  const key = parseAgentKey(form.agentKey);
  const params = view.plan.params;
  const stepWallet = ctx.stepWalletFor(account);
  const build =
    open && deps && stepWallet && params && key.ok
      ? grantBuild(deps, stepWallet, {
          params,
          agentPublicKey: key.publicKey,
          name,
        })
      : null;

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await readSmallFile(file);
    if (text === null) {
      setFileProblem(GRANT_FORM.fileFailed);
      return;
    }
    // A file that is not a public key (a private key file, a recovery file) is said and never put in the form, so its text
    // is not shown on screen or kept in the page.
    const read = parseAgentKey(text);
    if (!read.ok) {
      setFileProblem(read.words);
      return;
    }
    setFileProblem(null);
    set("agentKey", text);
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2"
      data-testid="agent-grant"
    >
      <h4 className="text-sm font-semibold" id={`${id}-title`}>
        {SECTION.grant}
      </h4>
      {ctx.historyFailed ? (
        <ReadFailed
          retry={ctx.historyRetry}
          testId="agent-grant-read-failed"
          words={NOT_READY_WORDS.readFailed}
        />
      ) : ctx.runnerFailed ? (
        <ReadFailed
          retry={ctx.runnerRetry}
          testId="agent-grant-allowance-failed"
          words={NOT_READY_WORDS.readFailed}
        />
      ) : reading ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="agent-grant-reading"
          role="status"
        >
          {GRANT_FORM.readFirst}
        </p>
      ) : incomplete ? (
        <p className="text-sm" data-testid="agent-grant-capped">
          {LIST_WORDS.capped}
        </p>
      ) : (
        <>
          <p className="text-sm" data-testid="agent-ceiling">
            {view.ceilingText}
          </p>
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor={`${id}-agentKey`}>
              {GRANT_FORM.agentKey}
            </label>
            <p
              className="text-sm text-muted-foreground"
              id={`${id}-agentKey-help`}
            >
              {GRANT_FORM.agentKeyHelp}
            </p>
            <textarea
              aria-describedby={describe("agentKey", `${id}-agentKey-help`)}
              aria-invalid={view.problems.agentKey ? true : undefined}
              autoComplete="off"
              className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              data-testid="agent-grant-key"
              id={`${id}-agentKey`}
              onChange={(event) => set("agentKey", event.target.value)}
              rows={3}
              spellCheck={false}
              value={form.agentKey}
            />
            <FieldProblem
              id={`${id}-agentKey-problem`}
              testId="agent-grant-key-problem"
              words={view.problems.agentKey}
            />
            <label className="text-sm" htmlFor={`${id}-file`}>
              {GRANT_FORM.chooseFile}
            </label>
            <input
              accept=".json,.txt,text/plain,application/json"
              aria-describedby={fileProblem ? `${id}-file-problem` : undefined}
              data-testid="agent-grant-file"
              id={`${id}-file`}
              onChange={(event) => void chooseFile(event.target.files?.[0])}
              type="file"
            />
            <FieldProblem
              id={`${id}-file-problem`}
              testId="agent-grant-file-problem"
              words={fileProblem ?? undefined}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor={`${id}-recipients`}>
              {GRANT_FORM.recipients}
            </label>
            <p
              className="text-sm text-muted-foreground"
              id={`${id}-recipients-help`}
            >
              {GRANT_FORM.recipientsHelp}
            </p>
            <textarea
              aria-describedby={describe("recipients", `${id}-recipients-help`)}
              aria-invalid={view.problems.recipients ? true : undefined}
              autoComplete="off"
              className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              data-testid="agent-grant-recipients"
              id={`${id}-recipients`}
              onChange={(event) => set("recipients", event.target.value)}
              ref={firstField}
              rows={3}
              spellCheck={false}
              value={form.recipients}
            />
            <FieldProblem
              id={`${id}-recipients-problem`}
              testId="agent-grant-recipients-problem"
              words={view.problems.recipients}
            />
          </div>
          {(
            [
              ["perPayment", GRANT_FORM.perPayment, "decimal"],
              ["total", GRANT_FORM.total, "decimal"],
              ["endDay", GRANT_FORM.endDay, "text"],
            ] as const
          ).map(([field, label, mode]) => (
            <div className="flex flex-col gap-1" key={field}>
              <label className="text-sm font-medium" htmlFor={`${id}-${field}`}>
                {label}
              </label>
              <Input
                aria-describedby={describe(field)}
                aria-invalid={view.problems[field] ? true : undefined}
                autoComplete="off"
                data-testid={`agent-grant-${field}`}
                id={`${id}-${field}`}
                inputMode={mode}
                onChange={(event) => set(field, event.target.value)}
                placeholder={field === "endDay" ? "2026-12-31" : undefined}
                value={form[field]}
              />
              <FieldProblem
                id={`${id}-${field}-problem`}
                testId={`agent-grant-${field}-problem`}
                words={view.problems[field]}
              />
            </div>
          ))}
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium" htmlFor={`${id}-name`}>
              {GRANT_FORM.name}
            </label>
            <p className="text-sm text-muted-foreground" id={`${id}-name-help`}>
              {GRANT_FORM.nameHelp}
            </p>
            <Input
              aria-describedby={describe("name", `${id}-name-help`)}
              aria-invalid={view.problems.name ? true : undefined}
              autoComplete="off"
              data-testid="agent-grant-name"
              id={`${id}-name`}
              onChange={(event) => {
                setName(event.target.value);
                setProblem(null);
              }}
              spellCheck={false}
              value={name}
            />
            <FieldProblem
              id={`${id}-name-problem`}
              testId="agent-grant-name-problem"
              words={view.problems.name}
            />
          </div>
          {view.problems.wallet ? (
            <p className="text-sm text-destructive" role="alert">
              {view.problems.wallet}
            </p>
          ) : null}
          {problem ? (
            <p
              className="text-sm text-destructive"
              data-testid="agent-grant-problem"
              role="alert"
            >
              {problem}
            </p>
          ) : null}
          <Button
            aria-disabled={checking}
            className="self-start"
            data-testid="agent-grant-review"
            onClick={() => void review()}
            ref={button}
            type="button"
          >
            {GRANT_FORM.press}
          </Button>
        </>
      )}
      {given ? (
        <p className="text-sm" data-testid="agent-grant-given" role="status">
          {GRANT_FORM.given(given.name, account)}
        </p>
      ) : null}
      <PotDialog
        account={ready.address}
        action={`pq-grant:${pq.chainId}:${account}:${name}`}
        build={build}
        chainId={pq.chainId}
        confirmLabel={GRANT_FORM.confirmLabel}
        description={GRANT_FORM.dialogDescription}
        done={GRANT_FORM.done}
        lookLabel={GRANT_FORM.lookLabel}
        onClose={() => setOpen(false)}
        onLanded={() => {
          if (keys) {
            clearGrantName(keys.storage, pq.chainId, account);
            rememberGrantName(keys.storage, pq.chainId, account, name);
          }
          setGiven({ name });
          setForm(EMPTY);
          setName("");
          setTried(false);
          setReviewNow(null);
          ctx.reload();
        }}
        open={open}
        playMoney={numbers.playMoney}
        explain={pqProblem}
        problemAction="grant"
        returnFocus={button}
        testId="agent-grant-dialog"
        title={GRANT_FORM.dialogTitle}
        wallet={ready.wallet}
      >
        <p className="text-sm" data-testid="agent-grant-summary">
          {reviewWords(view, name)}
        </p>
        <p className="text-sm text-muted-foreground">{view.ceilingText}</p>
      </PotDialog>
    </section>
  );
}
