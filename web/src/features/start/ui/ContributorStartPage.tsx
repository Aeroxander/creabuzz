/**
 * Start a contributor project: a DAO with no token sale, whose new Shares come only from awards for reviewed work.
 *
 * Five steps, one at a time, the step in the address (`?step=work`) so a reload, the browser's Back and a link all land
 * on the same one: what is being made, what people can work on first, who checks the work, what is shared, and a review
 * with the one Start button. What is typed is kept as it is typed (in this browser once there is an account, for the
 * visit before), so nothing is lost to a reload, a Back, or the sign-up the last step asks for.
 *
 * This page owns the answers and the run; the steps only show them. Nothing blocks the way around the steps: Next
 * refuses only the answers on its own step, and says which; Back, the progress, Edit and Fix are never refused. Starting
 * makes the project in one transaction and publishes it (`use-contributor-start.ts`). People can submit work the moment
 * it exists. A run cut short by a reload or a refusal is offered again from where it stopped.
 */

import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

import { usePeopleWithWallets } from "@/features/launchpad/use-people";
import { raisesOffered } from "@/features/launchpad/lib/raises-offered";
import { testRecordsNotice } from "@/features/launchpad/lib/test-network";
import { relayWsUrl } from "@/shared/lib/relay-url";
import { PageHeader } from "@/shared/ui/PageHeader";
import { Button } from "@/shared/ui/button";
import { StepProgress } from "@/shared/ui/step-progress";

import {
  CONTRIBUTOR_DEFAULTS,
  type ContributorDraft,
  contributorSymbol,
  emptyProject,
} from "../lib/contributor-project";
import {
  STEP_KEYS,
  STEP_LABELS,
  type ContributorStep,
  type StepContext,
  type StepIssue,
  allIssues,
  nextStep,
  parseStep,
  prevStep,
  stepIndex,
  stepIssue,
  stepSearch,
} from "../lib/contributor-steps";
import {
  adoptAnonymousForm,
  anonymousFormKey,
  clearFormDraft,
  formDraftKey,
  isAnonymousFormKey,
  keptFormFor,
  loadFormDraft,
  saveFormDraft,
} from "../lib/start-form-draft";
import {
  clearIdea,
  handoffFinishedBy,
  type IdeaHandoff,
  takeHandoff,
} from "../lib/from-idea";
import { useContributorStart } from "../use-contributor-start";
import { useStartFromPitch } from "../use-start-from-pitch";
import { LeaveSharesSetup } from "./LeaveSharesSetup";
import { AboutStep } from "./contributor-start/AboutStep";
import { GateBanner } from "./contributor-start/GateBanner";
import {
  ACCOUNT_NOTE_ID,
  ReviewAccount,
} from "./contributor-start/ReviewAccount";
import { ReviewStep } from "./contributor-start/ReviewStep";
import { ReviewersStep } from "./contributor-start/ReviewersStep";
import { RunCard } from "./contributor-start/RunCard";
import { SharesStep } from "./contributor-start/SharesStep";
import { StepFooter } from "./contributor-start/StepFooter";
import { type StepFocus, StepFrame } from "./contributor-start/StepFrame";
import { StepProblem } from "./contributor-start/StepProblem";
import { WorkStep } from "./contributor-start/WorkStep";

const EMPTY: ContributorDraft = {
  name: "",
  pitch: "",
  symbol: "",
  ...CONTRIBUTOR_DEFAULTS,
  reviewers: "",
  quorum: "",
  reviewerTies: "",
  projects: [emptyProject(CONTRIBUTOR_DEFAULTS.projectCap)],
};

/** An empty form with the handed-over project's name and sentence in it. */
function filledFrom(idea: IdeaHandoff): ContributorDraft {
  return {
    ...EMPTY,
    name: idea.name,
    pitch: idea.pitch,
    symbol: contributorSymbol(idea.name),
  };
}

export function ContributorStartPage() {
  const start = useContributorStart();
  const { job, flow, gate } = start;
  const search = useSearch({ from: "/start/contributor" });
  const navigate = useNavigate();
  const step = parseStep(search.step);
  const fromBoard = useStartFromPitch(search.project, search.author);
  // The founder's own project, handed over by its page to have Shares set up for it. It is kept in this browser until
  // that project is made (or the founder asks for a separate one), so a reload or a closed tab still carries on the same
  // project instead of quietly making a second one. One kept the earlier way (for the visit only) is moved over once.
  // Never over a board team.
  const [fromIdea, setFromIdea] = useState<IdeaHandoff | null>(() =>
    search.project
      ? null
      : takeHandoff(localStorage, sessionStorage, start.me, relayWsUrl()),
  );
  // What was typed here before a reload or a closed tab, for this server, account and the project the form is for: a
  // board project, the founder's own project Shares are being set up for, or a new one (`lib/start-form-draft.ts`).
  // What was typed for one project is never brought back under another. Before anyone signs in it is kept for the
  // visit under no account, and follows the person who signs in: on this page, or after a sign-in that reloads it.
  const formKey = useMemo(
    () =>
      formDraftKey({
        server: relayWsUrl(),
        account: start.me,
        fromBoard: search.project,
        fromIdea: fromIdea?.id,
      }),
    [start.me, search.project, fromIdea?.id],
  );
  // The key the form on screen belongs to; nothing is kept under a new key before its own copy has been read.
  const [loadedKey, setLoadedKey] = useState(formKey);
  const [restored, setRestored] = useState<ContributorDraft | null>(() =>
    loadFormDraft(formKey),
  );
  // What was typed before this account signed in, when the page was reloaded by that sign-in: the account's form starts
  // from it, said nowhere (it is not "a draft from before", it is what they just typed).
  const [adopted] = useState<ContributorDraft | null>(() =>
    adoptAnonymousForm(formKey),
  );
  // True when this browser refused to keep the form, so a reload would lose it.
  const [saveRefused, setSaveRefused] = useState(false);
  // The project's own name and sentence fill a form that holds nothing kept for that project.
  const [draft, setDraft] = useState<ContributorDraft>(
    () => restored ?? adopted ?? (fromIdea ? filledFrom(fromIdea) : EMPTY),
  );
  const [symbolTouched, setSymbolTouched] = useState(
    restored !== null || adopted !== null,
  );
  // The steps whose Next (or Fix, or Start) has been pressed: their problems are said under the answers from then on.
  const [tried, setTried] = useState<ReadonlySet<ContributorStep>>(new Set());
  // The furthest step visited, so the progress can go back to any step already reached.
  const [furthest, setFurthest] = useState(stepIndex(step));
  // The form as it starts for this project: nothing typed yet is nothing to keep, or to call "what you typed before".
  const blank = useMemo(
    () => (fromIdea ? filledFrom(fromIdea) : EMPTY),
    [fromIdea],
  );
  const focus = useRef<StepFocus>("heading");
  const area = useRef<HTMLDivElement | null>(null);

  const go = (to: ContributorStep, want: StepFocus = "heading") => {
    focus.current = want;
    void navigate({
      to: "/start/contributor",
      search: (prev) => ({ ...prev, step: stepSearch(to) }),
    });
  };
  const addTried = (to: ContributorStep) =>
    setTried((was) => new Set(was).add(to));
  const resetSteps = () => {
    setTried(new Set());
    setFurthest(0);
  };
  const separateProject = () => {
    clearIdea(localStorage);
    setFromIdea(null);
    // The words were the other project's: a separate project starts from an empty form.
    setRestored(null);
    setDraft(EMPTY);
    setSymbolTouched(false);
    resetSteps();
    go("about");
  };

  // A team from the Projects board fills the form once, when it has been read; the founder can still change anything.
  // A form brought back from an earlier visit is not filled over: it already holds what the founder made of it.
  const [seeded, setSeeded] = useState(restored !== null || adopted !== null);
  // Signed in (or switched account) on this page: that account's earlier form comes back, unless something is typed.
  useEffect(() => {
    if (formKey === loadedKey) return;
    const kept = keptFormFor(formKey, draft, blank);
    setLoadedKey(formKey);
    if (!kept) return;
    setRestored(kept);
    setDraft(kept);
    setSymbolTouched(true);
    setSeeded(true);
  }, [formKey, loadedKey, draft, blank]);
  useEffect(() => {
    if (seeded || !fromBoard.start) return;
    setDraft(fromBoard.start.draft);
    setSymbolTouched(true);
    setSeeded(true);
  }, [seeded, fromBoard.start]);
  useEffect(() => setFurthest((was) => Math.max(was, stepIndex(step))), [step]);

  const done = job !== null && flow.phase === "done";
  // The handed-over project is made: that hand-off has done its work. A job for another project, finished earlier and
  // still kept here, leaves a newer hand-off alone.
  useEffect(() => {
    if (done && handoffFinishedBy(fromIdea, job)) clearIdea(localStorage);
  }, [done, fromIdea, job]);
  // Kept as it is typed, until the project is made; then it is not needed (the run kept its own copy). Once the account's
  // own copy is kept, the one made before signing in is dropped: nobody else on this browser should find it.
  useEffect(() => {
    if (formKey !== loadedKey || job !== null) return;
    const kept = saveFormDraft(formKey, draft, blank);
    setSaveRefused(!kept);
    if (kept && !isAnonymousFormKey(formKey))
      clearFormDraft(anonymousFormKey(formKey));
  }, [formKey, loadedKey, draft, job, blank]);
  useEffect(() => {
    if (done) clearFormDraft(formKey);
  }, [formKey, done]);
  const startOver = () => {
    clearFormDraft(formKey);
    setRestored(null);
    // Still setting up Shares for the same project: its name and sentence stay, as the line above the form says.
    setDraft(fromIdea ? filledFrom(fromIdea) : EMPTY);
    setSymbolTouched(false);
    resetSteps();
    // From the Projects board: its team fills the form again.
    setSeeded(false);
    go("about");
  };
  // Another project after this one: nothing of the one just made, and none of the hand-offs that were for it.
  const startAnother = () => {
    start.clear();
    clearFormDraft(formKey);
    setFromIdea(null);
    setRestored(null);
    setDraft(EMPTY);
    setSymbolTouched(false);
    resetSteps();
    focus.current = "heading";
    void navigate({ to: "/start/contributor", search: {} });
  };

  const set =
    (field: Exclude<keyof ContributorDraft, "projects" | "remixInvited">) =>
    (value: string) => {
      setDraft((current) => {
        const next = { ...current, [field]: value };
        // The short name follows the name until the founder types their own.
        if (field === "name" && !symbolTouched)
          next.symbol = value.trim() ? contributorSymbol(value) : "";
        // A project still at the most for one project follows it when it changes.
        if (field === "projectCap")
          next.projects = current.projects.map((project) =>
            project.shares === current.projectCap
              ? { ...project, shares: value }
              : project,
          );
        return next;
      });
      if (field === "symbol") setSymbolTouched(true);
    };
  const patch = (changes: Partial<ContributorDraft>) =>
    setDraft((current) => ({ ...current, ...changes }));

  // Every address known to be the founder's: the account they act with, and any wallet their name is linked to (D139).
  const people = usePeopleWithWallets();
  const founderAddresses = [
    ...(start.wallet.address ? [start.wallet.address] : []),
    ...(people.data ?? [])
      .filter((person) => person.pubkey === start.me)
      .map((person) => person.address),
  ];
  // On the weekly-sale kit the sale fields are part of the form: their problem comes after the rest. A project that opens
  // with backing is made by the pool kit, which takes at most 8 reviewers and a short name and symbol.
  const weekly = start.network?.weekly ?? null;
  const context: StepContext = { draft, founderAddresses, weekly };
  const issues = allIssues(context);
  const here = step === "review" ? null : stepIssue(step, context);
  // A problem is said under the answer it is about, once Next has been pressed on its step.
  const shown = tried.has(step) ? here : null;
  const errorFor = (field: keyof ContributorDraft) =>
    shown?.field === field ? shown.message : null;
  // Pressing Next with a problem keeps the founder here and takes the keyboard to the answer it is about.
  const showProblem = () =>
    requestAnimationFrame(() =>
      area.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus(),
    );
  const onNext = () => {
    if (here) {
      addTried(step);
      showProblem();
      return;
    }
    go(nextStep(step));
  };
  const onFix = (issue: StepIssue) => {
    addTried(issue.step);
    go(issue.step, "invalid");
  };
  const onStart = () => {
    setTried(new Set(STEP_KEYS));
    const first = issues[0];
    if (first) {
      go(first.step, "invalid");
      return;
    }
    void start.start(
      draft,
      search.project,
      fromIdea ? { id: fromIdea.id, name: fromIdea.name } : undefined,
    );
  };

  const raises = raisesOffered();
  const testNotice = testRecordsNotice(start.network?.chainId);
  const leave = (testId: string) => (
    <LeaveSharesSetup project={fromIdea} testId={testId} />
  );
  const items = STEP_KEYS.map((key, index) => {
    const reached = index <= Math.max(furthest, stepIndex(step));
    const problem = key === "review" ? null : stepIssue(key, context);
    return {
      key,
      label: STEP_LABELS[key],
      reached,
      state:
        key === step
          ? ("current" as const)
          : !reached || key === "review"
            ? ("todo" as const)
            : !problem
              ? ("done" as const)
              : tried.has(key)
                ? ("attention" as const)
                : ("todo" as const),
    };
  });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:py-8">
      <PageHeader title="Start a contributor project" />
      {fromBoard.problem ? (
        <p
          className="text-sm text-destructive"
          data-testid="contributor-from-board-problem"
          role="alert"
        >
          {fromBoard.problem}
        </p>
      ) : null}
      {fromBoard.retry ? (
        <Button
          className="self-start"
          data-testid="contributor-from-board-retry"
          onClick={fromBoard.retry}
          size="sm"
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      ) : null}

      {job ? (
        <RunCard fromIdea={fromIdea} onAnother={startAnother} start={start} />
      ) : (
        <>
          {/* Always there, so a screen reader hears it when this browser stops keeping the form. */}
          <p
            className={
              saveRefused
                ? "rounded-lg bg-secondary/60 px-3 py-2 text-sm"
                : "sr-only"
            }
            data-testid="contributor-form-not-kept"
            role="status"
          >
            {saveRefused
              ? "This browser is not keeping what you type here, so reloading or closing this tab would lose it."
              : null}
          </p>
          {fromIdea ? (
            <div
              className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary/60 px-3 py-2 text-sm"
              data-testid="contributor-carry-on"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                Adding Shares to{" "}
                <span className="font-semibold">{fromIdea.name}</span>
              </span>
              <Button
                data-testid="contributor-separate"
                onClick={separateProject}
                size="sm"
                type="button"
                variant="outline"
              >
                Start a separate project
              </Button>
            </div>
          ) : null}
          {restored ? (
            <div
              className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary/60 px-3 py-2 text-sm"
              data-testid="contributor-form-restored"
            >
              <span>Draft restored</span>
              <Button
                data-testid="contributor-form-start-over"
                onClick={startOver}
                size="sm"
                type="button"
                variant="outline"
              >
                Start over
              </Button>
            </div>
          ) : null}
          <StepProgress
            items={items}
            label="Steps to start a contributor project"
            onGo={(key) => go(key as ContributorStep)}
            testId="contributor-progress"
          />
          {step === "review" ? null : (
            <GateBanner gate={gate} project={fromIdea} />
          )}
          <div ref={area}>
            <StepFrame
              focus={focus}
              footer={
                <StepFooter
                  onBack={
                    step === "about" ? undefined : () => go(prevStep(step))
                  }
                >
                  {step === "review" ? (
                    <Button
                      aria-describedby={gate.ok ? undefined : ACCOUNT_NOTE_ID}
                      data-testid="contributor-submit"
                      disabled={!gate.ok}
                      type="submit"
                    >
                      Start the project
                    </Button>
                  ) : (
                    <Button data-testid="contributor-next" type="submit">
                      Next
                    </Button>
                  )}
                </StepFooter>
              }
              onSubmit={step === "review" ? onStart : onNext}
              step={step}
            >
              {step === "about" ? (
                <AboutStep
                  draft={draft}
                  errorFor={errorFor}
                  patch={patch}
                  set={set}
                />
              ) : step === "work" ? (
                <WorkStep
                  draft={draft}
                  errorFor={errorFor}
                  fromBoard={fromBoard.start}
                  issue={shown}
                  patch={patch}
                  set={set}
                />
              ) : step === "reviewers" ? (
                <ReviewersStep
                  draft={draft}
                  errorFor={errorFor}
                  leave={leave("contributor-people-leave")}
                  me={start.me}
                  patch={patch}
                  set={set}
                />
              ) : step === "shares" ? (
                <SharesStep
                  draft={draft}
                  errorFor={errorFor}
                  patch={patch}
                  set={set}
                  testNotice={testNotice}
                  weekly={weekly !== null}
                />
              ) : (
                <ReviewStep
                  draft={draft}
                  issues={issues}
                  onEdit={(to) => go(to)}
                  onFix={onFix}
                  testNotice={testNotice}
                >
                  <ReviewAccount
                    kept={!saveRefused}
                    onUnlocked={() => {
                      start.rereadProjects();
                      void people.refetch();
                    }}
                    project={fromIdea}
                    start={start}
                  />
                  {start.startError ? (
                    <p
                      className="text-sm text-red-700 dark:text-red-300"
                      data-testid="contributor-start-error"
                      role="alert"
                    >
                      {start.startError}
                    </p>
                  ) : null}
                  {/* Said only once there is an account to ask: with none, the account block says what to do. */}
                  {start.wallet.address ? (
                    <p className="text-xs text-muted-foreground">
                      {start.wallet.kind === "passkey"
                        ? "You confirm once with your passkey, and we cover the fees."
                        : "Your wallet app asks you to confirm once."}
                    </p>
                  ) : null}
                </ReviewStep>
              )}
              {step === "review" ? null : (
                <StepProblem issue={shown} onGo={(to) => go(to)} />
              )}
            </StepFrame>
          </div>
        </>
      )}

      {raises ? (
        <Link
          className="self-start text-sm text-muted-foreground underline"
          to="/start"
        >
          Other ways to start
        </Link>
      ) : null}
    </div>
  );
}
