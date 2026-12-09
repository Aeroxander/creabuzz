/**
 * Starting a project: first where it is (still being built, or live), then its name, one line on what it is, and
 * optionally a kind of project and a longer description.
 *
 * What comes after depends on that first answer, and is optional both ways:
 *
 *   - Being built: a first milestone, what and by when ("10 people try it", 20 December). It is saved as the project's
 *     main goal, so the goal card and the promise record show it and the founder marks it reached or missed later.
 *   - Live: where it is today, users and revenue last month. They are saved as the project's first growth numbers
 *     (`@creaton/core/project/growth.ts`), shown as reported by the team.
 *
 * The project made is the lightest kind there is: a public page with no Shares, no money, no reviewers and nothing
 * sent to the network.
 *
 * Up to two records are published, in this order: the project, then its milestone or its numbers. If the second does
 * not go through the project exists without it, and the form tries the second again on its own, never the project a
 * second time.
 *
 * What is typed is kept for this visit (session storage), so signing up or a failed send does not lose it.
 *
 * Pure and alias-free: `quick-start.test.mjs` drives it under `node --test`.
 */

import { IDEA_PITCH_MAX, ideaIssue } from "../../launchpad/lib/idea.ts";
import { startCategory } from "../../launchpad/lib/categories.ts";
import {
  type GoalInput,
  GOAL_LIMITS,
  newGoalId,
} from "../../launchpad/lib/goals.ts";
import {
  type GrowthCurrency,
  type GrowthNumbers,
  growthFromDraft,
  growthProblem,
  isGrowthCurrency,
} from "../../launchpad/lib/growth.ts";

/** Where the project is. Empty until the founder picks. */
type StartPhase = "" | "building" | "live";

export interface QuickStartDraft {
  phase: StartPhase;
  name: string;
  /** One line on what it is: the sentence under the project's name. */
  pitch: string;
  /** A longer description, optional. */
  about: string;
  /** One of the fixed categories, or empty for none. */
  category: string;
  /** The kind of AI project whose starter wording was picked (`aiProjectKinds.ts`), or empty. Never sent anywhere. */
  kind: string;
  /** Being built: the first milestone, optional. */
  milestone: string;
  /** Being built: the milestone's date, `YYYY-MM-DD`. Needed when there is a milestone. */
  by: string;
  /** Live: users today, as typed. Optional. */
  users: string;
  /** Live: revenue last month, as typed. Optional. */
  revenue: string;
  currency: GrowthCurrency;
}

export const EMPTY_QUICK_START: QuickStartDraft = {
  phase: "",
  name: "",
  pitch: "",
  about: "",
  category: "",
  kind: "",
  milestone: "",
  by: "",
  users: "",
  revenue: "",
  currency: "USD",
};

/**
 * The form started from a Projects-board project (D84): its name and its sentence go into the boxes that are still
 * empty. What the person already typed (or kept from before a reload) is never replaced.
 */
export function fillFromBoard(
  draft: QuickStartDraft,
  board: { name: string; pitch: string },
): QuickStartDraft {
  const name = draft.name.trim() === "" ? board.name.trim() : draft.name;
  const pitch = draft.pitch.trim() === "" ? board.pitch.trim() : draft.pitch;
  return name === draft.name && pitch === draft.pitch
    ? draft
    : { ...draft, name, pitch };
}

/** Said when the Projects board could not be read, so a board project could not be filled in. */
export const BOARD_UNREAD =
  "The Projects board could not be read just now, so this project was not filled in. Nothing changed. Try again.";

/**
 * Which id a press on Start makes the project under, when a Projects-board project may be named: "board" (its own id, so
 * the board links to it), "fresh" (none was named, or it is known to be gone or someone else's), or "hold" (it is still
 * read, or its read failed: a fresh id now would make a second project beside the board's, so nothing is made yet).
 */
export function boardIdChoice(input: {
  named: boolean;
  isLoading: boolean;
  readFailed: boolean;
  filled: boolean;
}): "board" | "fresh" | "hold" {
  if (!input.named) return "fresh";
  if (input.isLoading || input.readFailed) return "hold";
  return input.filled ? "board" : "fresh";
}

/** The longest a longer description may be. */
export const ABOUT_MAX = 2_000;

/** The one line the project is made with. */
export function quickStartPitch(draft: Pick<QuickStartDraft, "pitch">): string {
  return draft.pitch.trim();
}

/** Whether the founder wrote a milestone (and the project is being built). */
export function hasMilestone(draft: QuickStartDraft): boolean {
  return draft.phase === "building" && draft.milestone.trim() !== "";
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A `YYYY-MM-DD` date as a day at noon UTC, or null when it is not a real date. */
function dayOf(value: string): Date | null {
  const match = DATE_RE.exec(value);
  if (!match) return null;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12),
  );
  return date.toISOString().slice(0, 10) === value ? date : null;
}

/** "By 20 December 2026". */
export function byLine(value: string): string {
  const date = dayOf(value);
  return date
    ? `By ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`
    : "";
}

/**
 * The milestone as the project's main goal: the milestone in the founder's words, and its date as how everyone will
 * know (it is reached by then, or it is not).
 */
export function quickStartGoal(
  draft: QuickStartDraft,
  goalId: string,
): GoalInput {
  return {
    id: goalId,
    level: "primary",
    text: draft.milestone.trim(),
    how: byLine(draft.by),
    state: "open",
    reason: "",
  };
}

/** A live project's numbers today, or an empty object when it has none (or the project is being built). */
export function quickStartNumbers(draft: QuickStartDraft): GrowthNumbers {
  return draft.phase === "live" ? growthFromDraft(draft) : {};
}

/** The answers the form can point at when one is missing or wrong. */
export type QuickStartField =
  | "phase"
  | "name"
  | "pitch"
  | "about"
  | "milestone"
  | "by"
  | "users"
  | "revenue";

/**
 * Why the project cannot be started yet and which answer it is about, or null when it can: the first in the form's
 * order. `today` is the founder's own date (`YYYY-MM-DD`): a milestone cannot be due before it.
 */
export function quickStartProblem(
  draft: QuickStartDraft,
  today: string = localToday(),
): { field: QuickStartField; message: string } | null {
  if (draft.phase === "")
    return {
      field: "phase",
      message: "Say whether you are building it or it is live.",
    };
  const pitch = quickStartPitch(draft);
  const project = ideaIssue({ name: draft.name, pitch });
  if (project) {
    // The shared check speaks of an idea; here it is a project. It checks the name first, then the sentence.
    const aboutName = ideaIssue({
      name: draft.name,
      pitch: "long enough to pass",
    });
    if (aboutName)
      return {
        field: "name",
        message:
          aboutName === "Give your idea a name."
            ? "Give your project a name."
            : aboutName,
      };
    return { field: "pitch", message: project };
  }
  if (draft.about.trim().length > ABOUT_MAX)
    return {
      field: "about",
      message: `Keep the description under ${ABOUT_MAX.toLocaleString("en")} characters.`,
    };
  if (draft.phase === "building") {
    const milestone = draft.milestone.trim();
    if (milestone === "" && draft.by === "") return null;
    if (milestone.length < 3)
      return { field: "milestone", message: "Say what the milestone is." };
    if (milestone.length > GOAL_LIMITS.text)
      return {
        field: "milestone",
        message: `Keep the milestone under ${GOAL_LIMITS.text} characters.`,
      };
    if (dayOf(draft.by) === null)
      return { field: "by", message: "Pick the date it is due." };
    if (draft.by < today)
      return { field: "by", message: "Pick a date from today on." };
    return null;
  }
  return growthProblem(draft);
}

/** Today in the founder's own time zone, as `YYYY-MM-DD`. */
function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** {@link quickStartProblem}'s words alone. */
export function quickStartIssue(draft: QuickStartDraft): string | null {
  return quickStartProblem(draft)?.message ?? null;
}

/**
 * Whether something just published can be read back, asked a few times with a pause between. A server may take a
 * moment to show a new record; the page that opens next should find it there. Bounded: after the last try it answers
 * false and the caller says so, instead of waiting for ever. A read that fails counts as "not yet".
 */
export async function readableSoon(
  read: () => Promise<boolean>,
  options: {
    tries?: number;
    waitMs?: number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<boolean> {
  const tries = options.tries ?? 5;
  const waitMs = options.waitMs ?? 600;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      if (await read()) return true;
    } catch {
      // Not readable yet.
    }
    if (attempt < tries - 1) await sleep(waitMs);
  }
  return false;
}

const KEY = "creaton.start.quick";

interface DraftStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** What was typed earlier in this visit, or an empty form. A draft kept by an older form loads with what still fits. */
export function loadQuickStart(
  store: DraftStore | null | undefined,
): QuickStartDraft {
  try {
    const value: unknown = JSON.parse(store?.getItem(KEY) ?? "null");
    if (!value || typeof value !== "object") return EMPTY_QUICK_START;
    const raw = value as Record<string, unknown>;
    const text = (field: unknown, max = 300) =>
      typeof field === "string" ? field.slice(0, max) : "";
    return {
      phase: raw.phase === "building" || raw.phase === "live" ? raw.phase : "",
      name: text(raw.name),
      pitch: text(raw.pitch),
      about: text(raw.about, ABOUT_MAX),
      category: startCategory(raw.category),
      kind: typeof raw.kind === "string" ? raw.kind.slice(0, 40) : "",
      milestone: text(raw.milestone),
      by: text(raw.by, 10),
      users: text(raw.users, 20),
      revenue: text(raw.revenue, 20),
      currency: isGrowthCurrency(raw.currency) ? raw.currency : "USD",
    };
  } catch {
    return EMPTY_QUICK_START;
  }
}

/** Keep what is typed for this visit. A refused write only means a reload starts empty. */
export function saveQuickStart(
  store: DraftStore | null | undefined,
  draft: QuickStartDraft | null,
): void {
  try {
    if (draft) store?.setItem(KEY, JSON.stringify(draft));
    else store?.removeItem(KEY);
  } catch {
    // Storage refused: nothing kept.
  }
}

/**
 * Put what was typed on Home ("What are you making?") into Start's draft as its one line, so Start opens with it filled
 * in. Every other answer already in the draft stays as it is. Nothing is sent: the project is made only when Start's
 * own button is pressed.
 */
export function savePitchToDraft(
  store: DraftStore | null | undefined,
  pitch: string,
): void {
  const text = pitch.trim().slice(0, IDEA_PITCH_MAX);
  saveQuickStart(store, { ...loadQuickStart(store), pitch: text });
}

const MADE_KEY = "creaton.start.quick.made";

/** The project this visit made whose milestone or numbers are still to be saved, and the id a milestone will have. */
export interface MadeProject {
  id: string;
  author: string;
  /**
   * The goal's id, fixed when the project was made. A retry, even after a reload, sends the same goal again; with a
   * new id each time, a send whose answer was lost would leave the project with two main goals.
   */
  goalId: string;
}

/**
 * The project made earlier in this visit by `me`, whose goal was not saved yet, or null. Kept so a reload between the
 * two sends carries on with the goal instead of making a second project.
 */
export function loadMadeProject(
  store: DraftStore | null | undefined,
  me: string | null,
  /** Makes a goal id for an entry kept before goal ids were stored with it. */
  mint: () => string = newGoalId,
): MadeProject | null {
  try {
    const value: unknown = JSON.parse(store?.getItem(MADE_KEY) ?? "null");
    if (!value || typeof value !== "object" || me === null) return null;
    const { id, author, goalId } = value as Record<string, unknown>;
    if (typeof id !== "string" || id === "" || author !== me) return null;
    if (typeof goalId === "string" && goalId !== "")
      return { id, author: me, goalId };
    // Kept before the goal's id was stored with it. The project is still the one to carry on (dropping the entry
    // would make a second project on the next press); it is given a goal id now, kept so a later retry sends the same.
    const made = { id, author: me, goalId: mint() };
    saveMadeProject(store, made);
    return made;
  } catch {
    return null;
  }
}

/** Remember the project made (or forget it, once its goal is saved). */
export function saveMadeProject(
  store: DraftStore | null | undefined,
  made: MadeProject | null,
): void {
  try {
    if (made) store?.setItem(MADE_KEY, JSON.stringify(made));
    else store?.removeItem(MADE_KEY);
  } catch {
    // Storage refused: a reload would start a new project instead of carrying on.
  }
}

const ATTEMPT_KEY = "creaton.start.quick.attempt";

/** The id a press of Start was about to publish a project under. */
export interface StartAttempt {
  id: string;
  author: string;
}

/**
 * The id the last press tried to publish under, for `me`, or null. Kept before anything is sent: a publish can land
 * on the server while its answer is lost, and the next press must then find that project and carry on with it, not
 * see its id as taken and make a second project beside it.
 */
export function loadStartAttempt(
  store: DraftStore | null | undefined,
  me: string | null,
): StartAttempt | null {
  try {
    const value: unknown = JSON.parse(store?.getItem(ATTEMPT_KEY) ?? "null");
    if (!value || typeof value !== "object" || me === null) return null;
    const { id, author } = value as Record<string, unknown>;
    return typeof id === "string" && id !== "" && author === me
      ? { id, author: me }
      : null;
  } catch {
    return null;
  }
}

export function saveStartAttempt(
  store: DraftStore | null | undefined,
  attempt: StartAttempt | null,
): void {
  try {
    if (attempt) store?.setItem(ATTEMPT_KEY, JSON.stringify(attempt));
    else store?.removeItem(ATTEMPT_KEY);
  } catch {
    // Storage refused: a lost answer could not be told from a clash, so the next press takes a new id.
  }
}

/**
 * What a press of Start does about the project itself, given the id an earlier press tried (if any) and whether the
 * person already has a record under an id.
 *
 * - An earlier press tried an id and a record is there under it: that press landed. Carry on with that project.
 * - Otherwise a new project is published under a fresh id from `fresh`, which is given the ids to avoid.
 */
export async function projectToStart(input: {
  attempt: StartAttempt | null;
  /** Whether the person has a record under this id, asked of the server. Throws when that cannot be read. */
  hasOwn: (id: string) => Promise<boolean>;
  /** A fresh id that is none of `taken`. */
  fresh: (taken: readonly string[]) => string;
  /** The person's own ids, as read. */
  mine: readonly string[];
}): Promise<{ id: string; adopt: boolean }> {
  const { attempt, hasOwn, fresh, mine } = input;
  // Nothing there under the earlier press's id: that press did not land, and this one starts afresh (the same name
  // gives the same id again; a changed name gets its own).
  if (attempt && (await hasOwn(attempt.id)))
    return { id: attempt.id, adopt: true };
  const taken = [...mine];
  let id = fresh(taken);
  // Asked once more, by id, just before publishing: a project made a moment ago elsewhere is not replaced.
  if (await hasOwn(id)) {
    taken.push(id);
    id = fresh(taken);
  }
  return { id, adopt: false };
}

/**
 * What a box holds after someone taps a suggestion chip. An empty box, or one still holding another suggestion, is
 * replaced; a box with the person's own words keeps them and gets the suggestion on a new line, so a tap never throws
 * away what was typed. Cut at `max`, the box's own limit.
 */
export function applySuggestion(
  current: string,
  suggestion: string,
  known: readonly string[],
  max: number,
): string {
  const text = current.trim();
  const next =
    text === "" || known.includes(text) ? suggestion : `${text}\n${suggestion}`;
  return next.slice(0, max);
}

const AFTER_SIGN_UP_KEY = "creaton.start.quick.after-sign-up";

/** How long a press of Start that is waiting for an account stays good: after that the person presses it again. */
const AFTER_SIGN_UP_MS = 15 * 60_000;

/**
 * Remember that Start was pressed while signed out, so the project is made as soon as the account exists, with no
 * second press. Sign-up may reload the page, so this lives in session storage next to the draft it belongs to.
 */
export function markStartAfterSignUp(
  store: DraftStore | null | undefined,
  now: number = Date.now(),
): void {
  try {
    store?.setItem(AFTER_SIGN_UP_KEY, String(now));
  } catch {
    // Storage refused: the person presses Start again once signed up.
  }
}

/** Whether Start is waiting for an account, without using it up. */
export function startAfterSignUpWaiting(
  store: DraftStore | null | undefined,
  now: number = Date.now(),
): boolean {
  try {
    const at = Number(store?.getItem(AFTER_SIGN_UP_KEY) ?? "");
    return Number.isFinite(at) && at > 0 && now - at <= AFTER_SIGN_UP_MS;
  } catch {
    return false;
  }
}

/**
 * Whether Start was waiting for an account, and forget that: it answers true once per press, so the project is made
 * once however many times the page re-renders or the account is announced. An old mark is forgotten and answers false.
 */
export function takeStartAfterSignUp(
  store: DraftStore | null | undefined,
  now: number = Date.now(),
): boolean {
  const waiting = startAfterSignUpWaiting(store, now);
  clearStartAfterSignUp(store);
  return waiting;
}

/** Forget a waiting press (the person changed the form, or pressed Start themselves). */
export function clearStartAfterSignUp(
  store: DraftStore | null | undefined,
): void {
  try {
    store?.removeItem(AFTER_SIGN_UP_KEY);
  } catch {
    // Storage refused: nothing to forget.
  }
}
