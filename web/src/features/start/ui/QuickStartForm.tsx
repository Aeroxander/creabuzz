/**
 * Start a project with three answers: its name, the goal, and how people will know it worked.
 *
 * It makes a public project page with no Shares, no money and no reviewers, so one person can finish it alone in under
 * a minute. Everything else (rooms, boards, Shares for people who help) is set up later from the project page. The
 * one-liner under the name is the goal's first 140 characters unless "More options" is opened, and a kind of
 * project (and, for an AI project, starter wording) is an optional row of chips.
 *
 * The project is published first, then its goal (`lib/quick-start.ts`). When the goal does not go through, the form
 * says the project was made, keeps what was written, and "Try again" sends only the goal. Someone without an account
 * gets the sign-up dialog when they press the button; once the account exists the project is made, with no second
 * press, and what they typed is still here if anything goes wrong. That one press is remembered in session storage
 * (sign-up may reload the page), used up the moment it starts, and guarded by `running` so the project is never sent
 * twice however many times the account is announced. The page opens with `?started=1` so it can welcome the founder.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AI_PROJECT_KINDS } from "@creaton/core/launchpad/aiProjectKinds.ts";

import { SIGN_UP_EVENT } from "@/features/identity/lib/account-copy";
import { onPasskeySessionChange } from "@/features/identity/lib/passkey-identity";
import { InviteOnlySignUpNotice } from "@/features/identity/ui/InviteOnlySignUpNotice";
import { SignRecovery } from "@/features/identity/ui/SignRecovery";
import { GOAL_LIMITS, newGoalId } from "@/features/launchpad/lib/goals";
import { IDEA_PITCH_MAX, ideaToInput } from "@/features/launchpad/lib/idea";
import { helpQueryKey } from "@/features/launchpad/use-help-requests";
import { EMPTY_CHAT } from "@/features/launchpad/use-launch-chat";
import {
  fetchOwnRecord,
  launchesQueryKey,
  useCreateLaunch,
  useOwnLaunchIds,
  useRemovedLaunchIds,
} from "@/features/launchpad/use-launches";
import { publishGoal } from "@/features/launchpad/use-project-record";
import { existingUserPubkey } from "@/shared/lib/identity";
import { type FailureWords, failureWords } from "@/shared/lib/readable-error";

import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { FailureNote } from "@/shared/ui/failure-note";
import { Input } from "@/shared/ui/input";
import { MoreInfo } from "@/shared/ui/more-info";

import { freshLaunchId } from "../lib/contributor-gate";
import {
  applySuggestion,
  clearStartAfterSignUp,
  EMPTY_QUICK_START,
  HOW_EXAMPLES,
  loadMadeProject,
  loadQuickStart,
  loadStartAttempt,
  type MadeProject,
  markStartAfterSignUp,
  projectToStart,
  saveStartAttempt,
  saveMadeProject,
  type QuickStartDraft,
  type QuickStartField,
  quickStartGoal,
  quickStartPitch,
  quickStartProblem,
  readableSoon,
  saveQuickStart,
  startAfterSignUpWaiting,
  takeStartAfterSignUp,
} from "../lib/quick-start";
import {
  AI_CATEGORY,
  AiProjectPanel,
  CategoryChips,
  HowExampleChips,
} from "./QuickStartChips";

/** Every suggestion a tap can put in a box, so a tap on another one replaces it instead of piling up. */
const KNOWN_GOALS = AI_PROJECT_KINDS.flatMap((kind) => [...kind.goalHints]);
const KNOWN_HOWS = [
  ...HOW_EXAMPLES.map((example) => example.text),
  ...AI_PROJECT_KINDS.flatMap((kind) => [...kind.howExamples]),
];

/** What happened in this form's own words, with the server's reason kept for whoever helps. */
function failed(text: string, cause: unknown): FailureWords {
  const reason = failureWords(cause);
  return { text, detail: reason.detail ?? reason.text };
}

const AREA_CLASS =
  "mt-1 w-full rounded-lg border border-input bg-transparent px-3 py-1.5 text-sm";

export function QuickStartForm() {
  const me = existingUserPubkey();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = useCreateLaunch();
  // The person's own project ids, read by author to the end. The list of every project is cut at its newest records,
  // so an older project of theirs may not be in it, and a new one with its id would replace it.
  const ownIds = useOwnLaunchIds(me);
  const removed = useRemovedLaunchIds(me);
  const [draft, setDraft] = useState<QuickStartDraft>(() =>
    loadQuickStart(sessionStorage),
  );
  const [issue, setIssue] =
    useState<ReturnType<typeof quickStartProblem>>(null);
  // Both saved, but the server has not shown the project back yet: said, with the link, instead of opening a page
  // that would say it was not found.
  const [notShownYet, setNotShownYet] = useState(false);
  const fields = useRef<
    Partial<Record<QuickStartField, HTMLInputElement | HTMLTextAreaElement>>
  >({});
  // Says that a press is in flight, at once and across renders: `busy` is state and a second call from an earlier
  // render still sees it false. Two calls (a press and the account being announced) must make one project.
  const running = useRef(false);
  const [pitchOpen, setPitchOpen] = useState(() => draft.pitch !== "");
  // The passkey sign-up does not reload the page, so the form hears about the new account here.
  const [, setAccountSeen] = useState(0);
  useEffect(
    () => onPasskeySessionChange(() => setAccountSeen((n) => n + 1)),
    [],
  );
  const [failure, setFailure] = useState<FailureWords | null>(null);
  const [busy, setBusy] = useState(false);
  // The project this visit already made, when its goal is still to be saved: a retry sends the goal, never a second
  // project. The goal keeps one id across retries, so a retried send is the same goal.
  const [made, setMadeState] = useState<MadeProject | null>(() =>
    loadMadeProject(sessionStorage, me),
  );
  const setMade = (next: MadeProject | null) => {
    saveMadeProject(sessionStorage, next);
    setMadeState(next);
  };

  useEffect(() => {
    saveQuickStart(sessionStorage, draft);
  }, [draft]);

  // Coming from Home with the goal already typed: the cursor goes to the one answer that is still empty. Once, on arrival.
  // biome-ignore lint/correctness/useExhaustiveDependencies: arrival only; later typing must never move the cursor
  useEffect(() => {
    if (made === null && draft.name === "" && draft.goal !== "")
      fields.current.name?.focus();
  }, []);

  // Any change to the form takes back a press that was waiting for an account: the project made is what is on screen.
  const change = (update: (was: QuickStartDraft) => QuickStartDraft) => {
    setDraft(update);
    setIssue(null);
    clearStartAfterSignUp(sessionStorage);
  };
  const set = (field: keyof QuickStartDraft) => (value: string) =>
    change((was) => ({ ...was, [field]: value }));
  const setCategory = (category: string) =>
    change((was) => ({
      ...was,
      category,
      kind: category === AI_CATEGORY ? was.kind : "",
    }));

  // A new project's id must not be one this person used before, so both lists are read first.
  const listsFailed = me !== null && (ownIds.isError || removed.isError);
  const listsRead = me === null || (ownIds.isSuccess && removed.isSuccess);

  const submit = async () => {
    if (busy || running.current) return;
    running.current = true;
    try {
      await send();
    } finally {
      running.current = false;
    }
  };

  const send = async () => {
    // Pressing the button is the press: one waiting for an account is no longer needed.
    clearStartAfterSignUp(sessionStorage);
    const problem = quickStartProblem(draft);
    setIssue(problem);
    if (problem) {
      // The keyboard goes to the answer that is missing, which names the problem as its description.
      fields.current[problem.field]?.focus();
      return;
    }
    // Signed out: the account dialog. What was typed is kept for when they come back.
    if (me === null) {
      markStartAfterSignUp(sessionStorage);
      window.dispatchEvent(new Event(SIGN_UP_EVENT));
      return;
    }
    if (!listsRead) return;
    setBusy(true);
    setFailure(null);
    let project = made;
    try {
      if (!project) {
        // An earlier press may have landed on the server while its answer was lost. Then the project is there under
        // the id that press tried, and this press carries on with it instead of making a second one beside it. If the
        // server cannot be asked, nothing is made.
        const plan = await projectToStart({
          attempt: loadStartAttempt(sessionStorage, me),
          hasOwn: async (id) => (await fetchOwnRecord(me, id)) !== null,
          fresh: (taken) =>
            freshLaunchId({
              name: draft.name,
              mine: [...taken],
              removed: removed.data ?? [],
            }),
          mine: ownIds.data ?? [],
        });
        if (!plan.adopt) {
          // The id is kept before anything is sent, so a lost answer can be told from a clash on the next press.
          saveStartAttempt(sessionStorage, { id: plan.id, author: me });
          await create.mutateAsync(
            ideaToInput({
              id: plan.id,
              name: draft.name,
              pitch: quickStartPitch(draft),
              category: draft.category,
              chat: EMPTY_CHAT,
            }),
          );
        }
        project = { id: plan.id, author: me, goalId: newGoalId() };
        setMade(project);
        saveStartAttempt(sessionStorage, null);
      }
    } catch (cause) {
      setFailure(failed("Not started. Your words are kept.", cause));
      setBusy(false);
      return;
    }
    try {
      await publishGoal(project, quickStartGoal(draft, project.goalId));
    } catch (cause) {
      setFailure(failed("Made, but the goal was not saved.", cause));
      setBusy(false);
      return;
    }
    // Both are saved. The page is opened once the server shows the project back, so it never opens on "not found".
    saveQuickStart(sessionStorage, null);
    const { id, author } = project;
    const shown = await readableSoon(
      async () => (await fetchOwnRecord(author, id)) !== null,
    );
    void queryClient.invalidateQueries({ queryKey: helpQueryKey });
    await queryClient
      .invalidateQueries({ queryKey: launchesQueryKey })
      .catch(() => undefined);
    setBusy(false);
    if (!shown) {
      setNotShownYet(true);
      return;
    }
    saveMadeProject(sessionStorage, null);
    void navigate({
      to: "/launchpad/$launchId",
      params: { launchId: id },
      search: { author, action: undefined, started: 1 },
    });
  };

  // The account now exists and Start was waiting for it: make the project, once. The press is used up before sending,
  // so a reload or a second announcement of the same account finds nothing waiting. It waits for the earlier-projects
  // read, as a press would; when that read failed, the person sees the failure and presses Start themselves.
  const submitNow = useRef(submit);
  submitNow.current = submit;
  useEffect(() => {
    if (me === null || !listsRead) return;
    if (!startAfterSignUpWaiting(sessionStorage)) return;
    if (takeStartAfterSignUp(sessionStorage)) void submitNow.current();
  }, [me, listsRead]);

  return (
    <form
      aria-label="Start a project"
      className="flex flex-col gap-4 rounded-2xl border border-primary/60 bg-primary/5 p-5"
      data-testid="quick-start"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {me === null ? <InviteOnlySignUpNotice where="start" /> : null}
      <div>
        <label className="text-sm font-medium" htmlFor="quick-name">
          Project name
        </label>
        <Input
          className="mt-1 bg-background max-sm:h-11"
          data-testid="quick-name"
          aria-describedby={issue?.field === "name" ? "quick-issue" : undefined}
          aria-invalid={issue?.field === "name" || undefined}
          ref={(el) => {
            if (el) fields.current.name = el;
          }}
          disabled={made !== null}
          id="quick-name"
          maxLength={60}
          onChange={(event) => set("name")(event.target.value)}
          placeholder="Nebula"
          value={draft.name}
        />
      </div>
      <div>
        <label className="text-sm font-medium" htmlFor="quick-goal">
          What is the goal?
        </label>
        <textarea
          className={`${AREA_CLASS} bg-background`}
          data-testid="quick-goal"
          aria-describedby={issue?.field === "goal" ? "quick-issue" : undefined}
          aria-invalid={issue?.field === "goal" || undefined}
          ref={(el) => {
            if (el) fields.current.goal = el;
          }}
          id="quick-goal"
          maxLength={GOAL_LIMITS.text}
          onChange={(event) => set("goal")(event.target.value)}
          placeholder="e.g. A first version for ten people"
          rows={2}
          value={draft.goal}
        />
      </div>
      <div>
        <label className="text-sm font-medium" htmlFor="quick-how">
          How will people know it worked?
        </label>
        <textarea
          className={`${AREA_CLASS} bg-background`}
          data-testid="quick-how"
          aria-describedby={issue?.field === "how" ? "quick-issue" : undefined}
          aria-invalid={issue?.field === "how" || undefined}
          ref={(el) => {
            if (el) fields.current.how = el;
          }}
          id="quick-how"
          maxLength={GOAL_LIMITS.how}
          onChange={(event) => set("how")(event.target.value)}
          placeholder="e.g. Ten people sign in this week"
          rows={2}
          value={draft.how}
        />
        <div className="mt-2">
          <HowExampleChips
            onPick={(text) =>
              change((was) => ({
                ...was,
                how: applySuggestion(
                  was.how,
                  text,
                  KNOWN_HOWS,
                  GOAL_LIMITS.how,
                ),
              }))
            }
          />
        </div>
      </div>
      <CategoryChips onChange={setCategory} value={draft.category} />
      {draft.category === AI_CATEGORY ? (
        <AiProjectPanel
          kind={draft.kind}
          onGoal={(text) =>
            change((was) => ({
              ...was,
              goal: applySuggestion(
                was.goal,
                text,
                KNOWN_GOALS,
                GOAL_LIMITS.text,
              ),
            }))
          }
          onHow={(text) =>
            change((was) => ({
              ...was,
              how: applySuggestion(was.how, text, KNOWN_HOWS, GOAL_LIMITS.how),
            }))
          }
          onKind={set("kind")}
        />
      ) : null}
      <details
        data-testid="quick-pitch-edit"
        onToggle={(event) => setPitchOpen(event.currentTarget.open)}
        open={pitchOpen}
      >
        <summary className="cursor-pointer text-sm font-semibold text-muted-foreground max-sm:py-3">
          More options
        </summary>
        {pitchOpen ? (
          <div className="mt-2">
            {quickStartPitch(draft) === "" ? null : (
              <p
                className="text-xs text-muted-foreground"
                data-testid="quick-pitch-preview"
              >
                {quickStartPitch(draft)}
              </p>
            )}
            <label
              className="mt-2 block text-sm font-medium"
              htmlFor="quick-pitch"
            >
              What is it, in one sentence?
            </label>
            <Input
              className="mt-1 bg-background max-sm:h-11"
              data-testid="quick-pitch"
              aria-describedby={
                issue?.field === "pitch" ? "quick-issue" : undefined
              }
              aria-invalid={issue?.field === "pitch" || undefined}
              ref={(el) => {
                if (el) fields.current.pitch = el;
              }}
              disabled={made !== null}
              id="quick-pitch"
              maxLength={IDEA_PITCH_MAX}
              onChange={(event) => set("pitch")(event.target.value)}
              placeholder="e.g. A free map of the night sky"
              value={draft.pitch}
            />
            <div className="mt-1">
              <MoreInfo label="If empty">
                The line under your project&apos;s name comes from your goal.
                Leave it empty to use the start of your goal.
              </MoreInfo>
            </div>
          </div>
        ) : null}
      </details>
      {issue ? (
        <p
          className="text-sm text-red-700 dark:text-red-300"
          data-testid="quick-issue"
          id="quick-issue"
          role="alert"
        >
          {issue.message}
        </p>
      ) : null}
      {failure && !busy ? (
        <FailureNote failure={failure} testId="quick-failed" />
      ) : null}
      {notShownYet && made && !busy ? (
        <p className="text-sm" data-testid="quick-not-shown" role="status">
          <Chip icon={LoaderCircle} tone="success">
            Saved, loading
          </Chip>
        </p>
      ) : null}
      {made && !busy ? (
        <p className="text-sm" data-testid="quick-made">
          <Link
            className="font-semibold underline"
            params={{ launchId: made.id }}
            search={{ author: made.author, action: undefined }}
            to="/launchpad/$launchId"
          >
            Open your project
          </Link>{" "}
          {notShownYet ? "in a moment." : "to set its goal there instead."}{" "}
          <Button
            className="h-auto p-0"
            onClick={() => {
              setMade(null);
              saveStartAttempt(sessionStorage, null);
              setFailure(null);
              setNotShownYet(false);
              setDraft(EMPTY_QUICK_START);
            }}
            size="sm"
            type="button"
            variant="link"
          >
            Or start a different project
          </Button>
        </p>
      ) : null}
      {listsFailed ? (
        <p className="text-sm" data-testid="quick-lists-failed" role="alert">
          Couldn't check your projects.{" "}
          <Button
            onClick={() => {
              void ownIds.refetch();
              void removed.refetch();
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </p>
      ) : null}
      <SignRecovery
        onUnlocked={() => void submit()}
        showHeadline
        testId="quick-sign-recovery"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          className="max-sm:h-11"
          data-testid="quick-start-go"
          disabled={busy || listsFailed || (me !== null && !listsRead)}
          type="submit"
        >
          {me === null && !busy && !made && !failure ? (
            <Lock aria-hidden />
          ) : null}
          {busy
            ? "Starting…"
            : made || failure
              ? "Try again"
              : "Start the project"}
        </Button>
        {me === null && !busy && !made && !failure ? (
          <span className="flex flex-wrap items-center gap-2">
            <Chip data-testid="quick-next" tone="neutral">
              Your words stay here
            </Chip>
            <MoreInfo label="What happens next?">
              Next you make a name for yourself. What you typed stays here.
            </MoreInfo>
          </span>
        ) : null}
        {me !== null && !listsRead && !listsFailed ? (
          <span
            className="inline-flex items-center"
            data-testid="quick-lists-loading"
            role="status"
          >
            <LoaderCircle
              aria-hidden
              className="h-4 w-4 animate-spin motion-reduce:animate-none"
            />
            <span className="sr-only">Checking your earlier projects</span>
          </span>
        ) : null}
      </div>
    </form>
  );
}
