/**
 * The money a list of projects shows on its rows (the scoreboard, the Projects list, Home's "Moving now"): the money in
 * the project, how many people back it and what one Share gives if taken out now, from the record the server signed for
 * the project's pot (`@creaton/core/pot/social/money-facts.ts`). A row with no record, a record signed by anyone else, a
 * launch that left the network or a record older than a day shows nothing: never an old figure, never a zero for what
 * is not known. A record older than three refresh periods ends its line with the time it is from ("as of 18 Nov, 14:05"),
 * as the project's own Money card says "Numbers as of". "Play money", and that the figures are not a return, are said
 * once above a list, not on every row.
 *
 * Pure and alias-free on purpose: `money-facts-view.test.mjs` drives it under `node --test`; the screens only draw its
 * answer.
 */

import {
  freshnessOf,
  type ProjectNumbers,
  timeText,
} from "@creaton/core/pot/record/numbers.ts";
import { mustSayPlayMoney } from "@creaton/core/pot/network.ts";
import { smallDollarsText } from "@creaton/core/pot/record/pot-words.ts";
import {
  type MoneyFacts,
  moneyFacts,
} from "@creaton/core/pot/social/money-facts.ts";

import {
  type PotProject,
  type RecordsRead,
  recordOf,
} from "./held-projects.ts";

/**
 * The newest record the server signed for each listed project's own pot, by the project's coordinate. A project whose
 * record was not read, was signed by someone else, names another project or left the network is not in it.
 */
export function recordsByProject(
  projects: readonly PotProject[],
  read: RecordsRead,
  signer: string,
): Map<string, ProjectNumbers> {
  const out = new Map<string, ProjectNumbers>();
  for (const project of projects) {
    const numbers = recordOf(project, read.events, signer);
    if (numbers) out.set(project.coordinate, numbers);
  }
  return out;
}

/** "6,382.99 dollars in the project · 2 backers · one Share gives 0.010121 dollars", or null when no fact is known. */
export function moneyFactsLine(facts: MoneyFacts): string | null {
  const parts = [
    facts.inProject === null
      ? null
      : `${smallDollarsText(facts.inProject)} dollars in the project`,
    facts.backers === null
      ? null
      : facts.backers === 0
        ? "no backers yet"
        : facts.backers === 1
          ? "1 backer"
          : `${facts.backers} backers`,
    facts.oneShareGives === null
      ? null
      : `one Share gives ${smallDollarsText(facts.oneShareGives)} dollars`,
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) return null;
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** What a list draws: each row's line, and what is said once above it. */
export interface ListMoney {
  /** The line of each row that has one, by coordinate. */
  lines: Map<string, string>;
  /** Some row shows figures from a record whose dollars are play money. */
  playMoney: boolean;
  /** Some row says what one Share gives: "not a return" is said once above the list. */
  notReturn: boolean;
}

/** The lines of the rows `coordinates` (the rows drawn, in order) at `now` (unix seconds). */
export function listMoney(
  records: ReadonlyMap<string, ProjectNumbers>,
  coordinates: readonly string[],
  now: number,
): ListMoney {
  const lines = new Map<string, string>();
  let playMoney = false;
  let notReturn = false;
  for (const coordinate of coordinates) {
    const record = records.get(coordinate);
    const facts = moneyFacts(record, now);
    const line = moneyFactsLine(facts);
    if (!record || line === null) continue;
    // Older than the server's refreshes should leave it: the line says when it is from, as the project's page does.
    lines.set(
      coordinate,
      freshnessOf(record, now).level === "as-of"
        ? `${line} · as of ${timeText(record.asOf.time)}`
        : line,
    );
    if (mustSayPlayMoney(record.playMoney)) playMoney = true;
    if (facts.oneShareGives !== null) notReturn = true;
  }
  return { lines, playMoney, notReturn };
}

/**
 * Whether "Most backed" may be missing a project, for the rows `projects`: "failed" when a request for some of their
 * records failed (Try again is offered), "partial" when an answer came back full or the list of projects was cut, null
 * when every record that could be there was read.
 */
export function backedGap(
  projects: readonly PotProject[],
  read: RecordsRead,
  cut: boolean,
): "failed" | "partial" | null {
  const keys = new Set(
    projects.map((p) => p.chainKey).filter((k): k is string => k !== null),
  );
  if (read.failed.some((k) => keys.has(k))) return "failed";
  if (cut || read.unsure.some((k) => keys.has(k))) return "partial";
  return null;
}

/** Said under "Most backed" when some projects' records could not be read. */
export const BACKED_FAILED =
  "Who backs some projects could not be read just now, so they are not in this list.";

/** Said under "Most backed" when the list may be missing a project. */
export const BACKED_PARTIAL =
  "This list covers the newest projects only, so a project may be missing. A project's page has its money.";
