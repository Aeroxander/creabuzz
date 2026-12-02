/**
 * The Work page's board: every open request and every task the person can see, placed in one of five lanes by what is
 * true of it now. Nothing here carries an amount of Shares or money, so there is no "Paid" lane: a task has no such
 * state (`launchpad/lib/tasks.ts`).
 *
 *   Open         requests for help that are still open (each project's newest)
 *   To accept    tasks given to someone who has not said yes
 *   In progress  tasks being done, and tasks the team sent back
 *   In review    work handed in, waiting for a check
 *   Done         work accepted, then tasks given up or cancelled
 *
 * A lane's cards come only from what was read: a lane that could not be read is not drawn empty by this file, because
 * the caller decides what to show for a read that failed. This file only places, filters and orders.
 *
 * Pure and alias-free: `work-board.test.mjs` drives it under `node --test`.
 */

import {
  type OpenHelpRequest,
  type RequestOffers,
  teamOf,
} from "../../launchpad/lib/help-request.ts";
import {
  founderOfCoordinate,
  openTasks,
  orderTime,
  type TaskState,
  taskStateLabel,
  type TaskView,
} from "../../launchpad/lib/tasks.ts";
import type { HelpSize } from "../../launchpad/lib/weekly-update.ts";
import { isAgentCategory } from "./open-to-agents.ts";
import type { SizeFilter } from "./open-work.ts";

export type LaneId = "open" | "accept" | "doing" | "review" | "done";

/** The lanes, left to right. The titles are one or two words each. */
export const LANES: ReadonlyArray<{ id: LaneId; title: string }> = [
  { id: "open", title: "Open" },
  { id: "accept", title: "To accept" },
  { id: "doing", title: "In progress" },
  { id: "review", title: "In review" },
  { id: "done", title: "Done" },
];

/** Which tasks: the ones given to the person, or every task of the projects they started or joined. */
export type Scope = "mine" | "projects";

/** A card's one button, when it has one. */
export type CardAction =
  | "offer"
  | "open"
  | "accept"
  | "hand-in"
  | "hand-in-again"
  | "check";

/** Why a card says more than its lane does. */
type CardFlag =
  | "sent-back"
  | "late"
  | "check-details"
  | "self-checked"
  | "given-up"
  | "cancelled"
  | "waiting-helper";

interface ProjectRef {
  id: string;
  author: string;
  name: string;
  team: ReadonlyArray<{ pubkey: string }>;
}

export interface WorkCard {
  key: string;
  kind: "request" | "task";
  lane: LaneId;
  project: { id: string; author: string; name: string };
  /** The request's words, or the task's. */
  title: string;
  size: HelpSize;
  /** A request's rough time, when it gave one. */
  time: string;
  /** When a request was asked, or a task was made. */
  at: number;
  /** When a task in Done was closed, or null. */
  closedAt: number | null;
  /** A task's due date (`YYYY-MM-DD`), or null. */
  due: string | null;
  late: boolean;
  /** Whole days past the due date, for a late task. */
  lateDays: number | null;
  taskId: string | null;
  /** The task's state, for a task card. */
  state: TaskState | null;
  updateId: string | null;
  updateAuthor: string | null;
  /** The person doing the task. */
  helper: string | null;
  /** Who made the task: the team's side of a step is told. */
  madeBy: string | null;
  /** Said by `taskStateLabel`, so the same task reads the same on every page. */
  stateLabel: string | null;
  /** A request's offers: null when they were not read in full (never "0 offers"). */
  offers: RequestOffers | null;
  flags: CardFlag[];
  /** Something in the "Needs you" strip is about this task. */
  needsYou: boolean;
  action: CardAction | null;
  /** The part of the project's page the card leads to. */
  hash: string;
}

export interface WorkLane {
  id: LaneId;
  title: string;
  /** Cards that passed the filters. */
  total: number;
  /** Cards this lane lost to the filters: with `total` 0, "nothing matches" rather than "nothing here". */
  hidden: number;
  cards: WorkCard[];
}

/** The tasks of one project, as the board reads them. */
export interface TaskSource {
  project: ProjectRef;
  tasks: readonly TaskView[];
}

export interface BoardInput {
  requests: readonly OpenHelpRequest[];
  /** The offers on the requests, or null when they could not be told. */
  offers: ReadonlyMap<string, RequestOffers> | null;
  /** The person's own tasks, by project. */
  mine: readonly TaskSource[];
  /** The tasks of the projects the person acts for. */
  ofProjects: readonly TaskSource[];
  scope: Scope;
  size: SizeFilter;
  /** `author:id` of one project, or null for all. */
  projectKey: string | null;
  agentsOnly: boolean;
  /** What a project is listed under, or null when that is not known. */
  categoryOf: (project: { id: string; author: string }) => string | null;
  /** The signed-in person, or null. */
  me: string | null;
  /** Now, in seconds. */
  now: number;
  /** Ids of handed-in tasks the person may check. */
  checkable: ReadonlySet<string>;
  /** Ids of tasks something in the "Needs you" strip is about. */
  needsTask: ReadonlySet<string>;
}

export const projectKeyOf = (project: { id: string; author: string }) =>
  `${project.author}:${project.id}`;

const DAY_MS = 86_400_000;

/** Whole days between a `YYYY-MM-DD` date and the UTC day of `now`; 0 when the date cannot be read. */
function daysPast(due: string, now: number): number {
  const was = Date.parse(`${due}T00:00:00Z`);
  const today = Date.parse(
    `${new Date(now * 1000).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  return Number.isNaN(was)
    ? 0
    : Math.max(0, Math.round((today - was) / DAY_MS));
}

function laneOf(task: TaskView): LaneId {
  switch (task.state) {
    case "offered":
      return "accept";
    case "in-progress":
    case "sent-back":
      return "doing";
    case "submitted":
      return "review";
    default:
      return "done";
  }
}

function actionOf(
  task: TaskView,
  me: string | null,
  checkable: ReadonlySet<string>,
): CardAction | null {
  if (me && task.helper === me) {
    if (task.state === "offered") return "accept";
    if (task.state === "in-progress") return "hand-in";
    if (task.state === "sent-back") return "hand-in-again";
    return null;
  }
  return task.state === "submitted" && checkable.has(task.id) ? "check" : null;
}

function flagsOf(task: TaskView, me: string | null): CardFlag[] {
  const flags: CardFlag[] = [];
  if (task.state === "sent-back") flags.push("sent-back");
  if (task.late) flags.push("late");
  if (task.disagreement || task.ignoredConfirmation || task.stepRemoved)
    flags.push("check-details");
  if (task.selfChecked) flags.push("self-checked");
  if (task.state === "given-up") flags.push("given-up");
  if (task.state === "cancelled") flags.push("cancelled");
  if (task.state === "offered" && task.helper !== me)
    flags.push("waiting-helper");
  return flags;
}

function closedAtOf(task: TaskView): number | null {
  if (task.state === "confirmed") return task.accepted?.confirmedAt ?? null;
  if (task.state === "given-up") return task.gaveUp?.at ?? null;
  if (task.state === "cancelled") return task.cancelled?.at ?? null;
  return null;
}

function taskCard(
  project: ProjectRef,
  task: TaskView,
  input: BoardInput,
): WorkCard {
  return {
    key: `task:${task.id}`,
    kind: "task",
    lane: laneOf(task),
    project: { id: project.id, author: project.author, name: project.name },
    title: task.what,
    size: task.size,
    time: "",
    at: task.madeAt,
    closedAt: closedAtOf(task),
    due: task.due,
    late: task.late,
    lateDays: task.late && task.due ? daysPast(task.due, input.now) : null,
    taskId: task.id,
    state: task.state,
    updateId: null,
    updateAuthor: null,
    helper: task.helper,
    madeBy: task.madeBy,
    stateLabel: taskStateLabel(
      task,
      input.me !== null && founderOfCoordinate(task.coordinate) === input.me,
    ),
    offers: null,
    flags: flagsOf(task, input.me),
    needsYou: input.needsTask.has(task.id),
    action: actionOf(task, input.me, input.checkable),
    hash: `task-${task.id}`,
  };
}

function requestCard(request: OpenHelpRequest, input: BoardInput): WorkCard {
  const own = input.me !== null && teamOf(request.project).has(input.me);
  return {
    key: `request:${request.updateId}`,
    kind: "request",
    lane: "open",
    project: {
      id: request.project.id,
      author: request.project.author,
      name: request.project.name,
    },
    title: request.ask.text,
    size: request.ask.size,
    time: request.ask.time,
    at: request.at,
    closedAt: null,
    due: null,
    late: false,
    lateDays: null,
    taskId: null,
    state: null,
    updateId: request.updateId,
    updateAuthor: request.updateAuthor,
    helper: null,
    madeBy: null,
    stateLabel: null,
    offers: input.offers?.get(request.updateId) ?? null,
    flags: [],
    needsYou: false,
    // A team cannot offer on its own request: its own page is where it answers the offers.
    action: own ? "open" : "offer",
    hash: `update-${request.updateId}`,
  };
}

/** Task cards in the order the project page lists them: late first, then soonest due, then by id. */
function openOrder(
  cards: Array<{ card: WorkCard; task: TaskView }>,
): WorkCard[] {
  const order = new Map(
    openTasks(cards.map(({ task }) => task)).map((task, i) => [task.id, i]),
  );
  return cards
    .map(({ card }) => card)
    .sort(
      (a, b) =>
        (order.get(a.taskId ?? "") ?? 0) - (order.get(b.taskId ?? "") ?? 0),
    );
}

/** Done: accepted work, newest check first, then given up and cancelled, newest first. A date ahead of now is now. */
function doneOrder(
  cards: Array<{ card: WorkCard; task: TaskView }>,
  now: number,
): WorkCard[] {
  const when = (card: WorkCard) => orderTime(card.closedAt ?? 0, now);
  const rank = (card: WorkCard) => (card.flags.some(isClosed) ? 1 : 0);
  return cards
    .map(({ card }) => card)
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        when(b) - when(a) ||
        ((a.taskId ?? "") < (b.taskId ?? "") ? -1 : 1),
    );
}

const isClosed = (flag: CardFlag) =>
  flag === "given-up" || flag === "cancelled";

/** Places everything in its lane, applies the filters, and counts what the filters hid. */
export function buildWorkBoard(input: BoardInput): {
  lanes: WorkLane[];
  hidden: number;
} {
  const wanted = (card: WorkCard) =>
    (input.size === "all" || card.size === input.size) &&
    (input.projectKey === null ||
      projectKeyOf(card.project) === input.projectKey) &&
    (!input.agentsOnly || isAgentCategory(input.categoryOf(card.project)));

  const hiddenIn: Record<LaneId, number> = {
    open: 0,
    accept: 0,
    doing: 0,
    review: 0,
    done: 0,
  };
  const keep = (card: WorkCard) => {
    if (wanted(card)) return true;
    hiddenIn[card.lane] += 1;
    return false;
  };

  const requests = input.requests
    .map((request) => requestCard(request, input))
    .filter(keep);

  const seen = new Set<string>();
  const byLane = new Map<LaneId, Array<{ card: WorkCard; task: TaskView }>>();
  const sources = input.scope === "mine" ? input.mine : input.ofProjects;
  for (const { project, tasks } of sources) {
    for (const task of tasks) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      const card = taskCard(project, task, input);
      if (!keep(card)) continue;
      const list = byLane.get(card.lane) ?? [];
      list.push({ card, task });
      byLane.set(card.lane, list);
    }
  }

  const cardsOf: Record<LaneId, WorkCard[]> = {
    open: requests,
    accept: openOrder(byLane.get("accept") ?? []),
    doing: openOrder(byLane.get("doing") ?? []),
    review: openOrder(byLane.get("review") ?? []),
    done: doneOrder(byLane.get("done") ?? [], input.now),
  };
  return {
    lanes: LANES.map(({ id, title }) => ({
      id,
      title,
      total: cardsOf[id].length,
      hidden: hiddenIn[id],
      cards: cardsOf[id],
    })),
    hidden: Object.values(hiddenIn).reduce((sum, n) => sum + n, 0),
  };
}

/** The projects that have a card on the board in either scope, by name: what the project filter offers. */
export function projectsOnBoard(
  input: Pick<BoardInput, "requests" | "mine" | "ofProjects">,
): Array<{ key: string; name: string }> {
  const out = new Map<string, string>();
  for (const { project } of input.requests)
    out.set(projectKeyOf(project), project.name);
  for (const { project, tasks } of [...input.mine, ...input.ofProjects])
    if (tasks.length > 0) out.set(projectKeyOf(project), project.name);
  return [...out]
    .map(([key, name]) => ({ key, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.key < b.key ? -1 : 1));
}

/**
 * The lane a person lands on: Open for a visitor, otherwise the first of To accept, In progress and In review that has
 * a card (so they land on what is theirs to move), otherwise Open.
 */
export function defaultLane(
  lanes: ReadonlyArray<Pick<WorkLane, "id" | "total">>,
  signedIn: boolean,
): LaneId {
  if (!signedIn) return "open";
  const mine = (["accept", "doing", "review"] as const).find(
    (id) => (lanes.find((lane) => lane.id === id)?.total ?? 0) > 0,
  );
  return mine ?? "open";
}
