/**
 * Your Shares across projects, on the portfolio page: which projects' records are asked for, and which of them list the
 * person's account as a holder. Copied from the phone app's list on You (`app/src/features/pot/YourSharesList.tsx`).
 *
 * The server's record only says where to look: what is held and what taking out gives are read from the chain on each row.
 * "None" is said only when every record that could list the account was read and none does. A record whose holders list
 * was cut, a project list that was cut, a read that failed or a record on another network leaves it uncertain, and then
 * the person is told where to look instead.
 *
 * Pure and alias-free on purpose: `held-projects.test.mjs` drives it under `node --test`; the screen only draws its answer.
 */

import { KIND_PROJECT_NUMBERS } from "@creaton/core/kinds.ts";
import {
  holdingHint,
  type NumbersEvent,
  type ProjectNumbers,
  parseNumbers,
} from "@creaton/core/pot/record/numbers.ts";

/** The most projects whose records are asked for at first, newest first; each "Check more projects" asks this many more. */
export const MOST_PROJECTS = 200;

/** The most records asked for in one request. */
export const KEYS_PER_ASK = 50;

/** A project from the server's list, as this needs it. */
export interface PotProject {
  id: string;
  author: string;
  name: string;
  /** The coordinate of its record (`37001:<author>:<id>`): a pot's record is believed only for this project. */
  coordinate: string;
  /** The key of the pot its record names; null when it names none. */
  chainKey: string | null;
}

/**
 * The records to ask for: the projects that name a pot, the newest `limit` of them (`MOST_PROJECTS` unless the person asked
 * for more), their keys in requests of `KEYS_PER_ASK`. The requests keep their keys as the limit grows, so the records
 * already read are not asked for again.
 */
export function recordsToAsk(
  projects: readonly PotProject[],
  limit: number = MOST_PROJECTS,
): {
  projects: PotProject[];
  asks: string[][];
  /** Projects that name a pot were left out by the bound. */
  cut: boolean;
  /** How many listed projects name a pot. */
  named: number;
} {
  const named = projects.filter((p) => p.chainKey);
  const kept = named.slice(0, Math.max(0, limit));
  const keys = [...new Set(kept.map((p) => p.chainKey as string))];
  const asks: string[][] = [];
  for (let i = 0; i < keys.length; i += KEYS_PER_ASK)
    asks.push(keys.slice(i, i + KEYS_PER_ASK));
  return {
    projects: kept,
    asks,
    cut: named.length > kept.length,
    named: named.length,
  };
}

/** One request's state: still out, failed, or answered with these records. */
export type AskAnswer =
  | { state: "pending" }
  | { state: "failed" }
  | { state: "answered"; events: readonly NumbersEvent[] };

/**
 * The requests' answers as one read, or undefined while any is still out (a request not answered yet is never read as
 * "no record"). A request that failed, or came back full, is kept apart by its keys.
 */
export function combineAsks(
  asks: readonly (readonly string[])[],
  answers: readonly AskAnswer[],
): RecordsRead | undefined {
  if (answers.length !== asks.length) return undefined;
  const events: NumbersEvent[] = [];
  const failed: string[] = [];
  const unsure: string[] = [];
  for (const [i, answer] of answers.entries()) {
    const keys = asks[i];
    if (answer.state === "pending") return undefined;
    if (answer.state === "failed") failed.push(...keys);
    else {
      events.push(...answer.events);
      if (!recordsWhole(keys, answer.events.length)) unsure.push(...keys);
    }
  }
  return { events, failed, unsure };
}

/**
 * One request's filter: the server's own records for these keys. A record is replaced by its newer version, so each key
 * has one; the limit leaves room for a server that keeps older ones too, and an answer that fills it is not trusted to
 * be whole (`recordsWhole`).
 */
export function recordsFilter(keys: readonly string[], signer: string) {
  return {
    kinds: [KIND_PROJECT_NUMBERS],
    authors: [signer],
    "#d": [...keys],
    limit: keys.length * 2,
  };
}

/** An answer to `recordsFilter(keys)` that came back with fewer records than its limit: no record was left out. */
export function recordsWhole(keys: readonly string[], answered: number) {
  return answered < recordsFilter(keys, "").limit;
}

/** What the records read gave. */
export interface RecordsRead {
  events: readonly NumbersEvent[];
  /** Keys whose request failed. */
  failed: readonly string[];
  /** Keys whose request came back full: a record may be missing from it. */
  unsure: readonly string[];
}

/** A project that lists the account, with its record. */
export interface HeldProject {
  project: PotProject;
  numbers: ProjectNumbers;
}

/** What the list shows. */
export interface HeldList {
  /** The projects whose record lists the account, on this build's network. */
  held: HeldProject[];
  /** Projects whose record could not be asked for (a Try again is offered). */
  failed: PotProject[];
  /** Every project that could list the account was read and checked: "none" may be said. */
  certain: boolean;
}

/** The newest record of `project` the server signed, when it is that project's own and still on the network. */
export function recordOf(
  project: PotProject,
  events: readonly NumbersEvent[],
  signer: string,
): ProjectNumbers | null {
  const key = project.chainKey?.toLowerCase();
  const own = events
    .filter((e) => e.tags.find((t) => t[0] === "d")?.[1]?.toLowerCase() === key)
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : -1));
  for (const event of own) {
    const numbers = parseNumbers(event, signer, {
      coordinate: project.coordinate,
      chainKey: project.chainKey,
    });
    if (numbers) return numbers.removed ? null : numbers;
  }
  return null;
}

/**
 * The projects whose newest record lists `account` as a holder, on the network `chainId` (the one this build reads).
 * `listCut` is true when the projects given are not every project the server has.
 */
export function heldProjects({
  projects,
  read,
  signer,
  account,
  chainId,
  listCut,
}: {
  projects: readonly PotProject[];
  read: RecordsRead;
  signer: string;
  account: string;
  chainId: number;
  listCut: boolean;
}): HeldList {
  const failedKeys = new Set(read.failed);
  const unsureKeys = new Set(read.unsure);
  const held: HeldProject[] = [];
  const failed: PotProject[] = [];
  let certain = !listCut;
  for (const project of projects) {
    if (!project.chainKey) continue;
    if (failedKeys.has(project.chainKey)) {
      failed.push(project);
      certain = false;
      continue;
    }
    const numbers = recordOf(project, read.events, signer);
    if (!numbers) {
      // No record found where one may have been left out of a full answer.
      if (unsureKeys.has(project.chainKey)) certain = false;
      continue;
    }
    const hint = holdingHint(numbers, [account]);
    if (!hint.certain) certain = false;
    if (!hint.listed) continue;
    // Held on another network: this build cannot read it, so it is not listed here, and "none" is not said.
    if (numbers.chainId !== chainId) {
      certain = false;
      continue;
    }
    held.push({ project, numbers });
  }
  return { held, failed, certain };
}

/**
 * The list once the server's projects and their records have both been read, or null while either is still read (the
 * section says it is looking). Before the project list answers there are no projects to ask about, and their records
 * "read" at once as nothing: that is never "none".
 */
export function heldListOf({
  projectsRead,
  read,
  ...rest
}: Omit<Parameters<typeof heldProjects>[0], "read"> & {
  projectsRead: boolean;
  read: RecordsRead | undefined;
}): HeldList | null {
  if (!projectsRead || read === undefined) return null;
  return heldProjects({ ...rest, read });
}

/** Said when no project lists the account and every one could be checked. */
export const HOLD_NO_SHARES =
  "You hold no Shares in the projects this server lists.";

/** Said when the list may be missing a project: where to look instead. */
export const LIST_UNSURE =
  "This list may be missing a project. Open a project's page to see what you hold there.";

/** Said when the records of some projects could not be read, naming them. */
export function failedWords(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(", ");
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  return `What you hold in ${shown}${more} could not be checked right now. Your money is not affected.`;
}

/** Said when the records could not be read at all. */
export const RECORDS_FAILED =
  "Your Shares could not be listed right now: the server did not answer. Your money is not affected.";

/**
 * The sentence under the rows, or null: "none" when certain and nothing is held, the unsure sentence when the list may be
 * missing a project. Never "none" on an unsure list.
 */
export function listNote(list: HeldList): string | null {
  if (!list.certain) return LIST_UNSURE;
  return list.held.length === 0 ? HOLD_NO_SHARES : null;
}

// --- Checking more projects -------------------------------------------------------------------------------------------

/** The press that checks the next projects (or reads more of the server's list first). */
export const CHECK_MORE = "Check more projects";

/** Said while the next projects are checked. */
export const CHECKING_MORE = "Checking more projects…";

/** Said when the server's next projects could not be read. */
export const MORE_PROJECTS_FAILED =
  "More projects could not be read from the server just now. Your money is not affected. Press “Check more projects” to try again.";

/** How far the list got: how many projects were checked, of how many the page has read so far. */
export interface Coverage {
  /** Projects whose records were asked for. */
  checked: number;
  /** Projects read from the server's list that name a pot. */
  named: number;
  /** The server lists more projects than the page has read. */
  moreOnServer: boolean;
  /** A "Check more projects" press is still being answered. */
  checking: boolean;
  /** The server's next projects could not be read. */
  moreFailed: boolean;
}

/**
 * What the list says about how far it got, and whether it offers "Check more projects". Every project read is either
 * checked or counted as not checked yet: a list that stopped short says so in numbers, never "none".
 */
export function coverageView(c: Coverage): {
  words: string | null;
  press: boolean;
} {
  if (c.checking) return { words: CHECKING_MORE, press: true };
  if (c.moreFailed) return { words: MORE_PROJECTS_FAILED, press: true };
  if (c.checked < c.named)
    return {
      words: `Checked ${c.checked} of ${c.named} projects for your Shares.`,
      press: true,
    };
  if (c.moreOnServer)
    return {
      words: `Checked ${c.checked} projects for your Shares. The server lists more.`,
      press: true,
    };
  return { words: null, press: false };
}

/**
 * What one "Check more projects" press does: check the next `MOST_PROJECTS` projects already read, or, when every one
 * read was checked, read the server's next page of projects and check those.
 */
export function checkMore({
  limit,
  checked,
  named,
}: {
  limit: number;
  checked: number;
  named: number;
}): { limit: number; readMoreProjects: boolean } {
  if (checked < named)
    return { limit: limit + MOST_PROJECTS, readMoreProjects: false };
  return {
    limit: Math.max(limit, named + MOST_PROJECTS),
    readMoreProjects: true,
  };
}
