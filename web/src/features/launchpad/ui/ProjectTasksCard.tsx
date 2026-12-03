/**
 * A project's open tasks: who each is with, what it is, what "done" means, how it stands, and when it is due. A late
 * task shows as late, at the top; it is never hidden. Finished and closed tasks are on the record card below.
 *
 * The team can also give someone a task directly. That person is named on it only once they say yes.
 *
 * Tasks are read for this project on their own (`useProjectTasks`). A read that fails says so, with a way to read
 * again; one that was cut short says a task or a step may be missing. An empty list is shown only for a finished read.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { useUserNames } from "@/features/profiles/use-profiles";
import { PersonSearch } from "@/features/social/ui/PersonSearch";
import { existingUserPubkey } from "@/shared/lib/identity";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { MoreInfo } from "@/shared/ui/more-info";

import { aiStarterKinds } from "../lib/ai-starters";
import { teamOf } from "../lib/help-request";
import { founderWorksAlone } from "../lib/task-checks";
import { HOW_WORK_COUNTS, mayViewTask, openTasks } from "../lib/tasks";
import { withReason } from "../lib/removals";
import { type Launch, launchCoordinate } from "../models";
import { useProjectTasks, useTaskActions } from "../use-tasks";
import { useSoloAccess } from "./SoloWinHost";
import { TaskForm } from "./TaskForm";
import { TaskRow } from "./TaskRow";

/** How many open tasks show at first, and how many more each press adds. */
const PAGE = 10;

/** The team's "Give someone a task": pick who (or yourself), then the task's words and its finish line. */
function DirectTask({
  launch,
  me,
  made,
  onDone,
  onCancel,
}: {
  /** The words of the tasks the project already has: a starter task already made is not offered again. */
  made: readonly string[];
  launch: Launch;
  me: string;
  onDone: (said: string) => void;
  onCancel: () => void;
}) {
  const { make } = useTaskActions(launch.record);
  const alone = foundsAlone(launch, me);
  const [helper, setHelper] = useState<string | null>(null);
  const names = useUserNames(helper ? [helper] : []);
  // The form opens because the person asked for it: the keyboard starts on its first control.
  const who = useRef<HTMLInputElement | null>(null);
  useEffect(() => who.current?.focus(), []);
  // An AI project is offered starter tasks to begin from; any other project none.
  const kinds = aiStarterKinds(launch.record.category);
  return (
    <TaskForm
      starters={kinds.length > 0 ? { kinds, made } : undefined}
      blocked={helper ? null : "Pick who the task is for."}
      busy={make.isPending}
      failed={
        make.isError ? withReason("The task was not made.", make.error) : null
      }
      onCancel={onCancel}
      onSend={(draft) => {
        if (!helper) return;
        make.mutate(
          { helper, ...draft },
          {
            onSuccess: (sent) =>
              onDone(
                sent.adopted
                  ? "An earlier try had already gone through, so nothing new was sent. The task is below."
                  : helper === me
                    ? alone
                      ? "Task made. Press “I did it” when it is done: nobody else is on this project yet, so you check it yourself."
                      : "Task made. Someone else on the team checks it when you hand it in."
                    : `Task made. It is ${names(helper)}'s once they say yes.`,
              ),
          },
        );
      }}
      testId="direct-task-form"
      title="Give someone a task"
    >
      <div className="mb-2" data-testid="direct-task-who">
        {helper ? (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              For{" "}
              <span className="font-semibold">
                {helper === me ? "you" : names(helper)}
              </span>
            </span>
            <Button
              onClick={() => setHelper(null)}
              size="sm"
              type="button"
              variant="outline"
            >
              Change
            </Button>
          </p>
        ) : (
          <>
            <p className="text-sm font-medium" id="direct-task-who-label">
              Who is it for
            </p>
            <p
              className="text-xs text-muted-foreground"
              data-testid="direct-task-public"
            >
              This page shows the task and their name only once they say yes.
              The task itself is a public record that names them.
            </p>
            <div className="mt-1">
              <PersonSearch
                inputId="direct-task-person"
                inputRef={who}
                inputTestId="direct-task-person"
                label="Who is the task for"
                me={me}
                onPick={setHelper}
              />
            </div>
            <Button
              className="mt-1"
              onClick={() => setHelper(me)}
              size="sm"
              type="button"
              variant="outline"
            >
              I'll do it myself
            </Button>
          </>
        )}
      </div>
    </TaskForm>
  );
}

/**
 * Whether `me` is this project's founder with nobody else on its team: the one person who checks their own work.
 * The same rule the task rows use (`founderWorksAlone`), asked of a task the founder would make for themself.
 */
function foundsAlone(launch: Launch, me: string | null): boolean {
  const { record } = launch;
  return (
    me === record.author &&
    founderWorksAlone(
      {
        helper: record.author,
        helperAgent: null,
        coordinate: launchCoordinate(record.author, record.id),
      },
      teamOf(record),
    )
  );
}

export function ProjectTasksCard({ launch }: { launch: Launch }) {
  const me = existingUserPubkey();
  const { record } = launch;
  const team = useMemo(() => teamOf(record), [record]);
  const read = useProjectTasks(record);
  const { tasks } = read;
  // A task its helper has not said yes to is shown to the team and to that person only.
  const open = useMemo(
    () =>
      tasks
        ? openTasks(tasks).filter((task) => mayViewTask(task, team, me))
        : [],
    [tasks, team, me],
  );
  const [shown, setShown] = useState(PAGE);
  const [giving, setGiving] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const section = useRef<HTMLElement | null>(null);
  // Cancel gives the keyboard back to the button that opened the form.
  const giveButton = useRef<HTMLButtonElement | null>(null);
  const [backToGive, setBackToGive] = useState(false);
  useEffect(() => {
    if (!backToGive || giving) return;
    giveButton.current?.focus();
    setBackToGive(false);
  }, [backToGive, giving]);
  const names = useUserNames(
    open.flatMap((task) => [
      task.helper,
      task.madeBy,
      ...(task.helperAgent?.owner ? [task.helperAgent.owner] : []),
      ...task.evidence.flatMap((piece) =>
        [...piece.sentBack, ...piece.confirmed].map((a) => a.by),
      ),
      ...task.moreTime.flatMap((ask) => (ask.granted ? [ask.granted.by] : [])),
    ]),
  );
  const onTeam = me !== null && team.has(me);
  const soloAccess = useSoloAccess();
  const alone = foundsAlone(launch, me);
  // "You are the only person" is true while nobody else has a task: someone else's task means someone else is here.
  const aloneOnly = alone && open.every((task) => task.helper === me);
  // Said in the card and focused there: the row a step was taken on may have left the list.
  const say = (text: string) => {
    setSaid(text);
    section.current?.focus();
  };

  if (!read.tasks) {
    if (!read.failed) return null;
    return (
      <section
        aria-label="Tasks"
        className="glass rounded-2xl border p-4"
        data-testid="project-tasks"
      >
        <p className="text-sm" data-testid="tasks-read-failed" role="alert">
          Couldn't read this project's tasks.{" "}
          <Button
            onClick={read.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </p>
      </section>
    );
  }
  // Nothing open, and nobody here who could make one: the section would only be a heading.
  if (open.length === 0 && !onTeam && read.complete && !said) return null;

  return (
    <section
      aria-labelledby="project-tasks-heading"
      className="glass rounded-2xl border p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="project-tasks"
      ref={section}
      tabIndex={-1}
    >
      <h2 className="text-sm font-bold" id="project-tasks-heading">
        Tasks
      </h2>
      {alone ? (
        <p className="text-sm text-muted-foreground" data-testid="tasks-alone">
          {aloneOnly
            ? "You are the only person on this project."
            : "Each task says what done means before anyone starts."}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Each task says what done means before anyone starts.
        </p>
      )}
      <div className="mt-1">
        <MoreInfo label="How work counts" testId="tasks-how-counts">
          {HOW_WORK_COUNTS} A project's team can change: steps count by who is
          on the team now.
        </MoreInfo>
      </div>
      {said ? (
        <p className="mt-2 text-sm" data-testid="tasks-said" role="status">
          {said}
        </p>
      ) : null}
      {read.complete ? null : (
        <p className="mt-2 text-sm" data-testid="tasks-read-cut" role="status">
          This project has more task records than could be read here, so a task
          or a step on one may be missing below.{" "}
          <Button
            onClick={read.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </p>
      )}
      {read.othersCut ? (
        <p
          className="mt-2 text-xs text-muted-foreground"
          data-testid="tasks-others-cut"
        >
          Answers from people who are not on the team could not all be read.
          They are never counted.
        </p>
      ) : null}
      {read.stale ? (
        <p className="mt-2 text-sm" role="status">
          Couldn't check for newer tasks.{" "}
          <Button
            onClick={read.retry}
            size="sm"
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        </p>
      ) : null}
      {open.length === 0 ? (
        read.complete ? (
          soloAccess.available ? (
            <EmptyState
              bare
              action={
                <Button
                  data-testid="add-task-solo"
                  onClick={() => soloAccess.open({ mode: "plan" })}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Add something to do
                </Button>
              }
              className="mt-3"
              line="What is one thing you can finish today?"
              testId="tasks-empty"
              title="Nothing to do yet."
            />
          ) : (
            <p
              className="mt-2 text-sm text-muted-foreground"
              data-testid="tasks-empty"
            >
              No open tasks. Accept an offer on a help request to make one, or
              give someone a task.
            </p>
          )
        ) : null
      ) : (
        <ul className="mt-3 flex flex-col gap-3" data-testid="open-tasks">
          {open.slice(0, shown).map((task) => (
            <TaskRow
              key={task.id}
              launch={launch}
              names={names}
              onSaid={say}
              task={task}
              team={team}
              viewer={me}
            />
          ))}
        </ul>
      )}
      {open.length > shown ? (
        <Button
          className="mt-2"
          onClick={() => setShown((n) => n + PAGE)}
          size="sm"
          type="button"
          variant="outline"
        >
          Show more tasks
        </Button>
      ) : null}
      {soloAccess.available && open.length > 0 ? (
        <Button
          className="mt-3"
          data-testid="add-task-solo"
          onClick={() => soloAccess.open({ mode: "plan" })}
          size="sm"
          type="button"
          variant="outline"
        >
          Add something to do
        </Button>
      ) : null}
      {onTeam && me ? (
        giving ? (
          <DirectTask
            launch={launch}
            made={(tasks ?? []).map((task) => task.what)}
            me={me}
            onCancel={() => {
              setGiving(false);
              setBackToGive(true);
            }}
            onDone={(text) => {
              setGiving(false);
              say(text);
            }}
          />
        ) : (
          <Button
            className="mt-3"
            data-testid="give-task"
            ref={giveButton}
            onClick={() => {
              setSaid(null);
              setGiving(true);
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Give someone a task
          </Button>
        )
      ) : null}
    </section>
  );
}
